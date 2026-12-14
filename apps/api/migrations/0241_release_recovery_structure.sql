-- source 0218_digital_production_identity 1
-- P01: new identities only; no historical business data backfill.
CREATE TABLE digital_production_customers (
  code text PRIMARY KEY, name text NOT NULL,
  product_groups text[] NOT NULL CHECK(cardinality(product_groups)>0), enabled boolean NOT NULL DEFAULT true
);

-- source 0218_digital_production_identity 3
CREATE TABLE digital_production_sources (
 source_id uuid PRIMARY KEY, created_by uuid NOT NULL REFERENCES app_users(id),
 development_type text NOT NULL CHECK(development_type IN ('头版','开发板')),
 design_style_no text NOT NULL CHECK(length(btrim(design_style_no)) BETWEEN 1 AND 100),
 temporary_style_no text, customer_code text REFERENCES digital_production_customers(code),
 created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- source 0218_digital_production_identity 4
CREATE TABLE digital_production_orders (
 production_order_id uuid PRIMARY KEY REFERENCES production_order_roots(production_order_id),
 source_id uuid UNIQUE REFERENCES digital_production_sources(source_id),
 customer_code text NOT NULL REFERENCES digital_production_customers(code),
 product_group text NOT NULL CHECK(product_group IN ('男装','女装','男童','女童')),
 design_style_no text NOT NULL CHECK(length(btrim(design_style_no)) BETWEEN 1 AND 100), temporary_style_no text,
 order_date date NOT NULL, contract_delivery_date date,
 primary_merchandiser_id uuid REFERENCES app_users(id),
 created_by uuid NOT NULL REFERENCES app_users(id), created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 version integer NOT NULL DEFAULT 1 CHECK(version>0),
 notification_policy text NOT NULL DEFAULT 'IN_APP_ONLY' CHECK(notification_policy='IN_APP_ONLY')
);

-- source 0218_digital_production_identity 5
CREATE INDEX digital_production_orders_creator_idx ON digital_production_orders(created_by,created_at DESC,production_order_id);

-- source 0218_digital_production_identity 6
CREATE INDEX digital_production_sources_creator_idx ON digital_production_sources(created_by,created_at DESC,source_id);

-- source 0218_digital_production_identity 7
CREATE TABLE digital_production_po_lines (
 line_id uuid PRIMARY KEY, production_order_id uuid NOT NULL REFERENCES digital_production_orders(production_order_id),
 position integer NOT NULL CHECK(position>0), po_number text, formal_style_no text, temporary_style_no text,
 color text NOT NULL CHECK(length(btrim(color)) BETWEEN 1 AND 100), color_foreign text, delivery_date date,
 UNIQUE(production_order_id,position), UNIQUE(production_order_id,line_id)
);

-- source 0218_digital_production_identity 8
CREATE UNIQUE INDEX digital_production_po_color_unique ON digital_production_po_lines(production_order_id,lower(btrim(color)));

-- source 0218_digital_production_identity 9
CREATE TABLE digital_production_po_sizes (
 line_id uuid NOT NULL REFERENCES digital_production_po_lines(line_id), size text NOT NULL CHECK(length(btrim(size)) BETWEEN 1 AND 100),
 quantity integer NOT NULL CHECK(quantity BETWEEN 1 AND 10000000), PRIMARY KEY(line_id,size)
);

-- source 0218_digital_production_identity 10
-- Explicit durable lifecycle identity. Later adapters must resolve with an explicit generation,
-- never infer legacy from a missing mapping or from a style-number/date match.
CREATE TABLE digital_production_child_links (
 module text NOT NULL CHECK(module IN ('sourcing','cutting','production','receiving','rework','pattern_room')),
 child_id uuid NOT NULL, production_order_id uuid NOT NULL REFERENCES digital_production_orders(production_order_id),
 workflow_generation text NOT NULL DEFAULT 'digital_production_v1' CHECK(workflow_generation='digital_production_v1'),
 created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(module,child_id), UNIQUE(module,child_id,production_order_id)
);

-- source 0218_digital_production_identity 11
CREATE UNIQUE INDEX digital_production_one_sourcing ON digital_production_child_links(production_order_id) WHERE module='sourcing';

-- source 0218_digital_production_identity 12
CREATE TABLE digital_production_child_lines (
 module text NOT NULL, child_id uuid NOT NULL, child_line_key text NOT NULL,
 production_order_id uuid NOT NULL, line_id uuid NOT NULL,
 PRIMARY KEY(module,child_id,child_line_key),
 FOREIGN KEY(module,child_id,production_order_id) REFERENCES digital_production_child_links(module,child_id,production_order_id),
 FOREIGN KEY(production_order_id,line_id) REFERENCES digital_production_po_lines(production_order_id,line_id)
);

-- source 0218_digital_production_identity 13
CREATE TRIGGER digital_production_child_links_immutable BEFORE UPDATE OR DELETE ON digital_production_child_links
 FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0218_digital_production_identity 14
CREATE TRIGGER digital_production_child_lines_immutable BEFORE UPDATE OR DELETE ON digital_production_child_lines
 FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0218_digital_production_identity 15
ALTER TABLE digital_production_orders ADD COLUMN creation_hash text NOT NULL;

-- source 0218_digital_production_identity 16
CREATE TABLE digital_production_commands (
 actor_id uuid NOT NULL REFERENCES app_users(id), command text NOT NULL, key text NOT NULL,
 payload_hash text NOT NULL, response jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(actor_id,command,key)
);

-- source 0218_digital_production_identity 17
CREATE TRIGGER digital_production_commands_immutable BEFORE UPDATE OR DELETE ON digital_production_commands
 FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0218_digital_production_identity 18
ALTER TABLE digital_production_child_links
 ADD COLUMN sourcing_case_id uuid GENERATED ALWAYS AS (CASE WHEN module='sourcing' THEN child_id END) STORED REFERENCES sourcing_cases(sourcing_case_id),
 ADD COLUMN cutting_order_id uuid GENERATED ALWAYS AS (CASE WHEN module='cutting' THEN child_id END) STORED REFERENCES cutting_orders(cutting_order_id),
 ADD COLUMN factory_order_id uuid GENERATED ALWAYS AS (CASE WHEN module='production' THEN child_id END) STORED REFERENCES sourcing_production_orders(production_order_id),
 ADD COLUMN receipt_id uuid GENERATED ALWAYS AS (CASE WHEN module='receiving' THEN child_id END) STORED REFERENCES receiving_receipts(receipt_id),
 ADD COLUMN rework_order_id uuid GENERATED ALWAYS AS (CASE WHEN module='rework' THEN child_id END) STORED REFERENCES rework_orders(rework_order_id),
 ADD COLUMN pattern_order_id uuid GENERATED ALWAYS AS (CASE WHEN module='pattern_room' THEN child_id END) STORED REFERENCES pattern_room_orders(order_id);

-- source 0218_digital_production_identity 19
CREATE UNIQUE INDEX digital_production_one_factory_order ON digital_production_child_links(production_order_id) WHERE module='production';

-- source 0218_digital_production_identity 20
CREATE FUNCTION guard_digital_child_sourcing() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE case_id uuid;
BEGIN
 IF NEW.module='production' THEN
   SELECT sourcing_case_id INTO case_id FROM sourcing_production_orders WHERE production_order_id=NEW.child_id;
 ELSIF NEW.module='cutting' THEN
   SELECT sourcing_case_id INTO case_id FROM cutting_orders WHERE cutting_order_id=NEW.child_id;
 ELSE RETURN NEW;
 END IF;
 IF NOT EXISTS(SELECT 1 FROM digital_production_child_links WHERE module='sourcing' AND child_id=case_id AND production_order_id=NEW.production_order_id) THEN
   RAISE EXCEPTION 'digital child must use the same whole-order sourcing case' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END;
$$;

-- source 0218_digital_production_identity 21
CREATE TRIGGER digital_child_sourcing_guard BEFORE INSERT ON digital_production_child_links FOR EACH ROW EXECUTE FUNCTION guard_digital_child_sourcing();

-- source 0218_digital_production_identity 22
CREATE FUNCTION guard_digital_order_identity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'digital identity cannot be deleted' USING ERRCODE='55000'; END IF;
 IF NEW.production_order_id<>OLD.production_order_id OR NEW.created_by<>OLD.created_by OR NEW.created_at<>OLD.created_at
    OR (OLD.source_id IS NOT NULL AND NEW.source_id IS DISTINCT FROM OLD.source_id) THEN
   RAISE EXCEPTION 'digital identity cannot be rebound' USING ERRCODE='55000';
 END IF;
 RETURN NEW;
END;
$$;

-- source 0218_digital_production_identity 23
CREATE TRIGGER digital_order_identity_guard BEFORE UPDATE OR DELETE ON digital_production_orders FOR EACH ROW EXECUTE FUNCTION guard_digital_order_identity();

-- source 0218_digital_production_identity 24
CREATE TRIGGER digital_source_identity_guard BEFORE UPDATE OR DELETE ON digital_production_sources FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0219_digital_production_access 13
ALTER TABLE digital_production_customers ADD COLUMN default_merchandiser_id uuid REFERENCES app_users(id);

-- source 0219_digital_production_access 14
-- Task identity/assignment anchor. P03 adds lifecycle facts to this exact identity.
CREATE TABLE digital_production_task_access (
 task_id uuid PRIMARY KEY,
 production_order_id uuid REFERENCES digital_production_orders(production_order_id),
 source_id uuid REFERENCES digital_production_sources(source_id),
 task_kind text NOT NULL,
 required_role text NOT NULL REFERENCES business_roles(role_code),
 assignee_id uuid REFERENCES app_users(id),
 created_by uuid NOT NULL REFERENCES app_users(id),
 created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CHECK (num_nonnulls(production_order_id,source_id)=1)
);

-- source 0219_digital_production_access 15
CREATE INDEX digital_task_order_access_idx ON digital_production_task_access(production_order_id,assignee_id);

-- source 0219_digital_production_access 16
CREATE INDEX digital_task_source_access_idx ON digital_production_task_access(source_id,assignee_id);

-- source 0219_digital_production_access 17
CREATE FUNCTION digital_task_access_identity_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'task identity is immutable' USING ERRCODE='55000'; END IF;
 IF ROW(NEW.task_id,NEW.production_order_id,NEW.source_id,NEW.task_kind,NEW.required_role,NEW.created_by,NEW.created_at)
 IS DISTINCT FROM ROW(OLD.task_id,OLD.production_order_id,OLD.source_id,OLD.task_kind,OLD.required_role,OLD.created_by,OLD.created_at)
 THEN RAISE EXCEPTION 'task identity is immutable' USING ERRCODE='55000'; END IF;
 RETURN NEW;
END $$;

-- source 0219_digital_production_access 18
CREATE TRIGGER digital_task_access_identity BEFORE UPDATE OR DELETE ON digital_production_task_access FOR EACH ROW EXECUTE FUNCTION digital_task_access_identity_guard();

-- source 0219_digital_production_access 19
CREATE TABLE digital_production_delegations (
 delegation_id uuid PRIMARY KEY,
 production_order_id uuid REFERENCES digital_production_orders(production_order_id),
 source_id uuid REFERENCES digital_production_sources(source_id),
 task_id uuid REFERENCES digital_production_task_access(task_id),
 delegate_id uuid NOT NULL REFERENCES app_users(id),
 purpose text NOT NULL CHECK(purpose IN ('technical','budget','execute')),
 granted_by uuid NOT NULL REFERENCES app_users(id),
 created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 expires_at timestamptz NOT NULL CHECK(expires_at>created_at),
 revoked_at timestamptz, revoked_by uuid REFERENCES app_users(id),
 CHECK(num_nonnulls(production_order_id,source_id,task_id)=1),
 CHECK((task_id IS NOT NULL AND purpose<>'budget') OR (task_id IS NULL AND purpose<>'execute')),
 CHECK((revoked_at IS NULL)=(revoked_by IS NULL))
);

-- source 0219_digital_production_access 20
CREATE INDEX digital_delegations_actor_idx ON digital_production_delegations(delegate_id,expires_at) WHERE revoked_at IS NULL;

-- source 0219_digital_production_access 21
CREATE FUNCTION digital_delegation_revoke_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'delegation history is immutable' USING ERRCODE='55000'; END IF;
 IF OLD.revoked_at IS NOT NULL OR NEW.revoked_at IS NULL OR NEW.revoked_by IS NULL
 OR (to_jsonb(NEW)-'revoked_at'-'revoked_by') IS DISTINCT FROM (to_jsonb(OLD)-'revoked_at'-'revoked_by')
 THEN RAISE EXCEPTION 'delegations may only be revoked' USING ERRCODE='55000'; END IF;
 RETURN NEW;
END $$;

-- source 0219_digital_production_access 22
CREATE TRIGGER digital_delegation_history BEFORE UPDATE OR DELETE ON digital_production_delegations FOR EACH ROW EXECUTE FUNCTION digital_delegation_revoke_only();

-- source 0219_digital_production_access 23
CREATE TABLE digital_production_delivery_requests (
 request_id uuid PRIMARY KEY,
 production_order_id uuid NOT NULL REFERENCES digital_production_orders(production_order_id),
 expected_version integer NOT NULL CHECK(expected_version>0),
 previous_date date, requested_date date NOT NULL,
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 1000),
 requested_by uuid NOT NULL REFERENCES app_users(id),
 created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- source 0219_digital_production_access 24
CREATE TABLE digital_production_delivery_decisions (
 request_id uuid PRIMARY KEY REFERENCES digital_production_delivery_requests(request_id),
 decision text NOT NULL CHECK(decision IN ('approved','rejected')),
 decided_by uuid NOT NULL REFERENCES app_users(id),
 created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- source 0219_digital_production_access 25
CREATE TRIGGER digital_delivery_request_immutable BEFORE UPDATE OR DELETE ON digital_production_delivery_requests FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0219_digital_production_access 26
CREATE TRIGGER digital_delivery_decision_immutable BEFORE UPDATE OR DELETE ON digital_production_delivery_decisions FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0220_digital_production_tasks 1
-- All new history is append-only. 0217 and legacy calendars remain unchanged.
CREATE TABLE digital_production_deadline_policies (
 node_key text NOT NULL, version integer NOT NULL CHECK(version>0), label text NOT NULL,
 sla_seconds numeric CHECK(sla_seconds>0), warning_ratio numeric NOT NULL CHECK(warning_ratio>0 AND warning_ratio<1),
 changed_by uuid REFERENCES app_users(id), changed_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 note text NOT NULL DEFAULT '', PRIMARY KEY(node_key,version)
);

-- source 0220_digital_production_tasks 3
CREATE TABLE digital_production_resource_lifecycle (
 resource_kind text NOT NULL CHECK(resource_kind IN ('order','source')), resource_id uuid NOT NULL,
 order_id uuid GENERATED ALWAYS AS (CASE WHEN resource_kind='order' THEN resource_id END) STORED REFERENCES digital_production_orders(production_order_id),
 source_id uuid GENERATED ALWAYS AS (CASE WHEN resource_kind='source' THEN resource_id END) STORED REFERENCES digital_production_sources(source_id),
 state text NOT NULL DEFAULT 'active' CHECK(state IN ('active','paused','cancelled')),
 changed_by uuid NOT NULL REFERENCES app_users(id),changed_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 reason text, PRIMARY KEY(resource_kind,resource_id)
);

-- source 0220_digital_production_tasks 4
ALTER TABLE digital_production_task_access ADD UNIQUE(task_id,task_kind);

-- source 0220_digital_production_tasks 5
CREATE TABLE digital_production_tasks (
 task_id uuid PRIMARY KEY REFERENCES digital_production_task_access(task_id),
 node_key text NOT NULL, FOREIGN KEY(task_id,node_key) REFERENCES digital_production_task_access(task_id,task_kind),
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','ready','blocked','completed','cancelled')),
 route_version integer NOT NULL CHECK(route_version>0), occurrence integer NOT NULL CHECK(occurrence>0),
 route_instance_id uuid NOT NULL,
 entered_at timestamptz, entered_quality text NOT NULL DEFAULT '缺失' CHECK(entered_quality IN ('现场登记','补报未核实','已核实','缺失')),
 completed_at timestamptz, completed_quality text NOT NULL DEFAULT '缺失' CHECK(completed_quality IN ('现场登记','补报未核实','已核实','缺失')), terminal_recorded_at timestamptz,
 blocked_reason text, baseline_clock_id uuid REFERENCES production_order_node_clocks(node_instance_id),
 created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CHECK(completed_at IS NULL OR entered_at IS NULL OR completed_at>=entered_at)
);

-- source 0220_digital_production_tasks 6
CREATE UNIQUE INDEX digital_task_route_occurrence ON digital_production_tasks(route_instance_id,node_key,occurrence);

-- source 0220_digital_production_tasks 7
CREATE TABLE digital_production_task_dependencies (
 task_id uuid NOT NULL REFERENCES digital_production_tasks(task_id),
 predecessor_id uuid NOT NULL REFERENCES digital_production_tasks(task_id),
 PRIMARY KEY(task_id,predecessor_id), CHECK(task_id<>predecessor_id)
);

-- source 0220_digital_production_tasks 8
CREATE TABLE digital_production_task_conditions (
 task_id uuid NOT NULL REFERENCES digital_production_tasks(task_id),
 condition_key text NOT NULL, stage text NOT NULL DEFAULT 'activation' CHECK(stage IN ('activation','completion')), satisfied boolean NOT NULL DEFAULT false, occurred_at timestamptz,
 PRIMARY KEY(task_id,condition_key)
);

-- source 0220_digital_production_tasks 9
CREATE TABLE digital_production_task_events (
 event_id uuid PRIMARY KEY, task_id uuid REFERENCES digital_production_tasks(task_id),
 resource_kind text CHECK(resource_kind IN ('order','source')), resource_id uuid,
 event_kind text NOT NULL, actor_id uuid NOT NULL REFERENCES app_users(id),
 occurred_at timestamptz, recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 time_quality text NOT NULL CHECK(time_quality IN ('现场登记','补报未核实','已核实','缺失')),
 corrects_event_id uuid REFERENCES digital_production_task_events(event_id), payload jsonb NOT NULL DEFAULT '{}'
);

-- source 0220_digital_production_tasks 10
CREATE INDEX digital_task_events_task_idx ON digital_production_task_events(task_id,recorded_at,event_id);

-- source 0220_digital_production_tasks 11
CREATE TABLE digital_production_deadline_revisions (
 revision_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 task_id uuid NOT NULL REFERENCES digital_production_tasks(task_id),
 policy_node_key text NOT NULL, policy_version integer NOT NULL,
 entered_at timestamptz, warning_at timestamptz, due_at timestamptz,
 reason text NOT NULL CHECK(reason IN ('activation','policy','correction','completion')),
 event_id uuid REFERENCES digital_production_task_events(event_id),
 changed_by uuid NOT NULL REFERENCES app_users(id),changed_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 FOREIGN KEY(policy_node_key,policy_version) REFERENCES digital_production_deadline_policies(node_key,version),
 CHECK((warning_at IS NULL)=(due_at IS NULL)),
 CHECK(due_at IS NULL OR (entered_at IS NOT NULL AND warning_at>=entered_at AND due_at>=warning_at))
);

-- source 0220_digital_production_tasks 12
CREATE INDEX digital_task_current_deadline_idx ON digital_production_deadline_revisions(task_id,revision_id DESC);

-- source 0220_digital_production_tasks 13
CREATE TABLE digital_production_event_intents (
 event_id uuid PRIMARY KEY REFERENCES digital_production_task_events(event_id),
 task_id uuid REFERENCES digital_production_tasks(task_id),
 event_kind text NOT NULL, created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 notification_policy text NOT NULL DEFAULT 'IN_APP_ONLY' CHECK(notification_policy='IN_APP_ONLY')
);

-- source 0220_digital_production_tasks 14
CREATE TRIGGER digital_deadline_policy_history BEFORE UPDATE OR DELETE ON digital_production_deadline_policies FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0220_digital_production_tasks 15
CREATE TRIGGER digital_task_event_history BEFORE UPDATE OR DELETE ON digital_production_task_events FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0220_digital_production_tasks 16
CREATE TRIGGER digital_deadline_revision_history BEFORE UPDATE OR DELETE ON digital_production_deadline_revisions FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0220_digital_production_tasks 17
CREATE TRIGGER digital_event_intent_history BEFORE UPDATE OR DELETE ON digital_production_event_intents FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0221_digital_production_notifications 1
-- Prompt receipts never update business tasks, deadlines or existing todo read state.
-- A monotonic intent order disambiguates multiple lifecycle events in one transaction.
ALTER TABLE digital_production_event_intents ADD COLUMN notification_sequence bigint GENERATED ALWAYS AS IDENTITY;

-- source 0221_digital_production_notifications 2
CREATE INDEX digital_intent_task_sequence ON digital_production_event_intents(task_id,notification_sequence DESC);

-- source 0221_digital_production_notifications 3
CREATE TABLE digital_production_notification_events (
 event_id uuid PRIMARY KEY,
 source_key text NOT NULL UNIQUE,
 task_id uuid REFERENCES digital_production_tasks(task_id),
 todo_id uuid,
 event_kind text NOT NULL,
 deadline_revision_id bigint REFERENCES digital_production_deadline_revisions(revision_id),
 created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CHECK ((task_id IS NULL) <> (todo_id IS NULL))
);

-- source 0221_digital_production_notifications 4
CREATE TABLE digital_production_notification_receipts (
 event_id uuid NOT NULL REFERENCES digital_production_notification_events(event_id),
 source_event_id uuid NOT NULL,
 recipient_id uuid NOT NULL REFERENCES app_users(id),
 shown_at timestamptz, acknowledged_at timestamptz,
 PRIMARY KEY(event_id,recipient_id),
 UNIQUE(source_event_id,recipient_id),
 CHECK(acknowledged_at IS NULL OR shown_at IS NOT NULL)
);

-- source 0221_digital_production_notifications 5
CREATE INDEX digital_notification_unseen ON digital_production_notification_receipts(recipient_id,event_id) WHERE shown_at IS NULL;

-- source 0221_digital_production_notifications 6
CREATE TABLE digital_production_notification_projection (
 event_id uuid PRIMARY KEY REFERENCES digital_production_event_intents(event_id),
 projected_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- source 0221_digital_production_notifications 7
CREATE TRIGGER digital_notification_event_history BEFORE UPDATE OR DELETE ON digital_production_notification_events FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0222_digital_development_documents 1
-- Development sources keep immutable published forms; material facts append separately.
CREATE TABLE digital_development_documents (
 source_id uuid PRIMARY KEY REFERENCES digital_production_sources(source_id),
 version integer NOT NULL CHECK(version>0),
 status text NOT NULL CHECK(status IN ('draft','published')),
 document jsonb NOT NULL CHECK(jsonb_typeof(document)='object'),
 published_at timestamptz,
 task_id uuid REFERENCES digital_production_tasks(task_id),
 updated_by uuid NOT NULL REFERENCES app_users(id),
 updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CHECK((status='published')=(published_at IS NOT NULL)),
 CHECK((status='published')=(task_id IS NOT NULL))
);

-- source 0222_digital_development_documents 2
CREATE FUNCTION guard_digital_development_publication() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.status='published' THEN RAISE EXCEPTION 'Published development document is immutable'; END IF;
 RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
END $$;

-- source 0222_digital_development_documents 3
CREATE TRIGGER digital_development_publication_immutable BEFORE UPDATE OR DELETE ON digital_development_documents
 FOR EACH ROW EXECUTE FUNCTION guard_digital_development_publication();

-- source 0222_digital_development_documents 4
CREATE TABLE digital_development_material_events (
 event_id uuid PRIMARY KEY,
 source_id uuid NOT NULL REFERENCES digital_development_documents(source_id),
 material_id uuid NOT NULL,
 action text NOT NULL CHECK(action IN ('到货','修改预计日期','确认代用')),
 expected_date date,
 note text NOT NULL,
 actor_id uuid NOT NULL REFERENCES app_users(id),
 created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CHECK(action<>'修改预计日期' OR expected_date IS NOT NULL),
 CHECK(action<>'确认代用' OR length(btrim(note))>0)
);

-- source 0222_digital_development_documents 5
CREATE INDEX digital_development_material_history ON digital_development_material_events(source_id,created_at,event_id);

-- source 0222_digital_development_documents 6
CREATE TRIGGER digital_development_material_history_immutable BEFORE UPDATE OR DELETE ON digital_development_material_events
 FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0222_digital_development_documents 7
CREATE TABLE digital_development_attachment_bindings (
 attachment_id uuid PRIMARY KEY REFERENCES attachments(attachment_id),
 source_id uuid NOT NULL REFERENCES digital_production_sources(source_id),
 bound_by uuid NOT NULL REFERENCES app_users(id),
 created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- source 0222_digital_development_documents 8
CREATE TRIGGER digital_development_attachment_history BEFORE UPDATE OR DELETE ON digital_development_attachment_bindings
 FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0222_digital_development_documents 9
ALTER TABLE digital_development_material_events ADD COLUMN sequence bigint GENERATED ALWAYS AS IDENTITY;

-- source 0222_digital_development_documents 10
ALTER TABLE digital_production_notification_events ADD COLUMN development_source_id uuid REFERENCES digital_production_sources(source_id);

-- source 0222_digital_development_documents 11
ALTER TABLE digital_production_notification_events DROP CONSTRAINT digital_production_notification_events_check;

-- source 0222_digital_development_documents 12
ALTER TABLE digital_production_notification_events ADD CONSTRAINT digital_notification_one_target CHECK(num_nonnulls(task_id,todo_id,development_source_id)=1);

-- source 0222_digital_development_documents 13
CREATE TABLE digital_development_notices (
 event_id uuid PRIMARY KEY REFERENCES digital_production_notification_events(event_id),
 source_id uuid NOT NULL REFERENCES digital_production_sources(source_id),
 title text NOT NULL
);

-- source 0223_digital_development_execution 2
CREATE TABLE digital_development_dispatch (
 source_id uuid PRIMARY KEY REFERENCES digital_production_sources(source_id),
 version integer NOT NULL DEFAULT 1 CHECK(version>0),
 pattern_worker_id uuid NOT NULL REFERENCES app_users(id),
 cutting_worker_id uuid NOT NULL REFERENCES app_users(id),
 sewing_worker_id uuid NOT NULL REFERENCES app_users(id),
 changed_by uuid NOT NULL REFERENCES app_users(id),
 changed_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- source 0223_digital_development_execution 3
CREATE TABLE digital_development_execution_facts (
 fact_id uuid PRIMARY KEY,
 source_id uuid NOT NULL REFERENCES digital_production_sources(source_id),
 task_id uuid REFERENCES digital_production_tasks(task_id),
 kind text NOT NULL CHECK(kind IN ('核配通过','缺项退回','补料复核','纸样完成','裁板完成','面料报告','面料决定')),
 payload jsonb NOT NULL,
 actor_id uuid NOT NULL REFERENCES app_users(id),
 recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 sequence bigint GENERATED ALWAYS AS IDENTITY
);

-- source 0223_digital_development_execution 4
CREATE INDEX digital_development_execution_history ON digital_development_execution_facts(source_id,sequence);

-- source 0223_digital_development_execution 5
CREATE UNIQUE INDEX digital_development_one_work_fact ON digital_development_execution_facts(task_id,kind) WHERE kind IN ('核配通过','缺项退回','纸样完成','裁板完成');

-- source 0223_digital_development_execution 6
CREATE TRIGGER digital_development_execution_history_immutable BEFORE UPDATE OR DELETE ON digital_development_execution_facts
 FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0223_digital_development_execution 7
CREATE TABLE digital_development_upload_purposes (
 attachment_id uuid PRIMARY KEY REFERENCES attachments(attachment_id),
 source_id uuid NOT NULL REFERENCES digital_production_sources(source_id),
 purpose text NOT NULL CHECK(purpose IN ('工艺开发板','面料报告')),
 uploaded_by uuid NOT NULL REFERENCES app_users(id),
 created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- source 0223_digital_development_execution 8
CREATE TRIGGER digital_development_upload_purpose_immutable BEFORE UPDATE OR DELETE ON digital_development_upload_purposes
 FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0224_digital_development_route 2
CREATE TABLE digital_development_route_facts (
 fact_id uuid PRIMARY KEY,
 source_id uuid NOT NULL REFERENCES digital_production_sources(source_id),
 task_id uuid REFERENCES digital_production_tasks(task_id),
 route_version integer NOT NULL CHECK(route_version>0),
 kind text NOT NULL CHECK(kind IN ('发工艺','工艺完成','工艺确认','转交车板','车板完成','洗水送出','洗水完成','尾查通过','尾查退回','最终设计确认','寄出','客户样板确认')),
 payload jsonb NOT NULL,
 actor_id uuid NOT NULL REFERENCES app_users(id),
 recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 sequence bigint GENERATED ALWAYS AS IDENTITY
);

-- source 0224_digital_development_route 3
CREATE UNIQUE INDEX digital_development_route_task_fact ON digital_development_route_facts(task_id,kind) WHERE task_id IS NOT NULL;

-- source 0224_digital_development_route 4
CREATE UNIQUE INDEX digital_development_customer_sample_fact ON digital_development_route_facts(source_id,route_version) WHERE kind='客户样板确认';

-- source 0224_digital_development_route 5
CREATE INDEX digital_development_route_history ON digital_development_route_facts(source_id,sequence);

-- source 0224_digital_development_route 6
CREATE TRIGGER digital_development_route_history_immutable BEFORE UPDATE OR DELETE ON digital_development_route_facts
FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0224_digital_development_route 7
-- Reuse the original pattern order, price snapshot, segments and wage qualification.
CREATE TABLE digital_development_pattern_links (
 source_id uuid PRIMARY KEY REFERENCES digital_production_sources(source_id),
 order_id uuid NOT NULL UNIQUE REFERENCES pattern_room_orders(order_id),
 linked_by uuid NOT NULL REFERENCES app_users(id),
 linked_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- source 0224_digital_development_route 8
CREATE TRIGGER digital_development_pattern_link_immutable BEFORE UPDATE OR DELETE ON digital_development_pattern_links
FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0225_digital_development_rounds 1
CREATE TABLE digital_development_rounds (
 source_id uuid NOT NULL REFERENCES digital_production_sources(source_id),
 round_number integer NOT NULL CHECK(round_number>=2),
 based_on_round integer NOT NULL CHECK(based_on_round>=1),
 document_version integer NOT NULL CHECK(document_version>0),
 document jsonb NOT NULL,
 origin text NOT NULL CHECK(origin IN ('客户新增要求','未达原要求','内部发现')),
 customer_comment text NOT NULL,
 internal_problem text NOT NULL,
 explanation text NOT NULL,
 categories text[] NOT NULL CHECK(cardinality(categories)>0),
 affected_nodes text[] NOT NULL CHECK(cardinality(affected_nodes)>0),
 output_kind text NOT NULL CHECK(output_kind IN ('整件样板','工艺布片')),
 route_nodes text[] NOT NULL CHECK(cardinality(route_nodes)>0),
 inherited jsonb NOT NULL,
 return_task_id uuid REFERENCES digital_production_tasks(task_id),
 route_id uuid NOT NULL UNIQUE,
 created_by uuid NOT NULL REFERENCES app_users(id),
 published_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(source_id,round_number),
 UNIQUE(source_id,document_version),
 CHECK(round_number=based_on_round+1),
 CHECK((origin='内部发现' AND length(btrim(internal_problem))>0 AND customer_comment='') OR (origin<>'内部发现' AND length(btrim(customer_comment))>0 AND internal_problem=''))
);

-- source 0225_digital_development_rounds 2
CREATE TRIGGER digital_development_round_immutable BEFORE UPDATE OR DELETE ON digital_development_rounds
FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0225_digital_development_rounds 3
CREATE TABLE digital_development_round_drafts (
 source_id uuid PRIMARY KEY REFERENCES digital_production_sources(source_id),
 version integer NOT NULL CHECK(version>0),
 based_on_round integer NOT NULL CHECK(based_on_round>=1),
 payload jsonb NOT NULL,
 updated_by uuid NOT NULL REFERENCES app_users(id),
 updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- source 0225_digital_development_rounds 4
ALTER TABLE digital_development_material_events ADD COLUMN route_version integer NOT NULL DEFAULT 1 CHECK(route_version>0);

-- source 0225_digital_development_rounds 5
CREATE VIEW digital_development_current_documents AS
SELECT d.source_id,COALESCE(r.document_version,d.version) AS version,d.status,
 COALESCE(r.document,d.document) AS document,COALESCE(r.published_at,d.published_at) AS published_at,
 d.task_id,d.updated_by,d.updated_at,COALESCE(r.round_number,1) AS round_number
FROM digital_development_documents d LEFT JOIN LATERAL(
 SELECT * FROM digital_development_rounds WHERE source_id=d.source_id ORDER BY round_number DESC LIMIT 1
)r ON true;

-- source 0225_digital_development_rounds 6
ALTER TABLE digital_development_notices ADD COLUMN round_number integer NOT NULL DEFAULT 1 CHECK(round_number>0);

-- source 0226_digital_production_budgets 1
-- P09: scoped online budget drafts, immutable published versions and preparation.
-- Existing sourcing cases, prices, approvals and historical orders are untouched.
ALTER TABLE sourcing_cases ADD COLUMN workflow_generation text NOT NULL DEFAULT 'legacy'
 CHECK(workflow_generation IN ('legacy','digital_production_v1'));

-- source 0226_digital_production_budgets 2
-- The adapter creates the case and its explicit mother link in one transaction.
-- A marked case can never commit as an orphan or change back to the old flow.
CREATE FUNCTION guard_budget_sourcing_generation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='UPDATE' AND OLD.workflow_generation IS DISTINCT FROM NEW.workflow_generation THEN
   RAISE EXCEPTION 'sourcing workflow generation is immutable' USING ERRCODE='23514';
 END IF;
 IF NEW.workflow_generation='digital_production_v1' AND NOT EXISTS(
   SELECT 1 FROM digital_production_child_links WHERE module='sourcing' AND child_id=NEW.sourcing_case_id
 ) THEN
   RAISE EXCEPTION 'digital sourcing requires an explicit mother link' USING ERRCODE='23514';
 END IF;
 RETURN NULL;
END;
$$;

-- source 0226_digital_production_budgets 3
CREATE CONSTRAINT TRIGGER budget_sourcing_generation_guard AFTER INSERT OR UPDATE ON sourcing_cases
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION guard_budget_sourcing_generation();

-- source 0226_digital_production_budgets 4
CREATE TABLE digital_budget_documents (
 production_order_id uuid PRIMARY KEY REFERENCES digital_production_orders(production_order_id),
 version integer NOT NULL CHECK(version>0),
 status text NOT NULL CHECK(status IN ('draft','published')),
 document jsonb NOT NULL CHECK(jsonb_typeof(document)='object'),
 updated_by uuid NOT NULL REFERENCES app_users(id),
 updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 published_at timestamptz
);

-- source 0226_digital_production_budgets 5
CREATE TABLE digital_budget_versions (
 production_order_id uuid NOT NULL REFERENCES digital_production_orders(production_order_id),
 version integer NOT NULL CHECK(version>0),
 document jsonb NOT NULL CHECK(jsonb_typeof(document)='object'),
 totals jsonb NOT NULL CHECK(jsonb_typeof(totals)='object'),
 published_by uuid NOT NULL REFERENCES app_users(id),
 published_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(production_order_id,version)
);

-- source 0226_digital_production_budgets 6
CREATE TRIGGER digital_budget_versions_immutable BEFORE UPDATE OR DELETE ON digital_budget_versions
 FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0226_digital_production_budgets 7
CREATE TABLE digital_budget_preparations (
 production_order_id uuid PRIMARY KEY REFERENCES digital_production_orders(production_order_id),
 budget_version integer NOT NULL,
 task_id uuid UNIQUE REFERENCES digital_production_tasks(task_id),
 FOREIGN KEY(production_order_id,budget_version) REFERENCES digital_budget_versions(production_order_id,version)
);

-- source 0226_digital_production_budgets 9
CREATE TABLE digital_budget_attachment_bindings (
 attachment_id uuid PRIMARY KEY REFERENCES attachments(attachment_id),
 production_order_id uuid NOT NULL REFERENCES digital_production_orders(production_order_id),
 bound_by uuid NOT NULL REFERENCES app_users(id),
 created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- source 0226_digital_production_budgets 10
CREATE TRIGGER digital_budget_attachment_bindings_immutable BEFORE UPDATE OR DELETE ON digital_budget_attachment_bindings
 FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0226_digital_production_budgets 11
-- Disposable copies preserve the original budget evidence and the existing
-- sourcing attachment ownership/immutability guards. Abandoned unbound copies
-- can be removed by the existing attachment cleanup job.
CREATE TABLE digital_budget_image_copies (
 production_order_id uuid NOT NULL,
 budget_version integer NOT NULL,
 source_attachment_id uuid NOT NULL REFERENCES attachments(attachment_id),
 actor_id uuid NOT NULL REFERENCES app_users(id),
 attachment_id uuid NOT NULL UNIQUE REFERENCES attachments(attachment_id) ON DELETE CASCADE,
 PRIMARY KEY(production_order_id,budget_version,source_attachment_id,actor_id),
 FOREIGN KEY(production_order_id,budget_version) REFERENCES digital_budget_versions(production_order_id,version)
);

-- source 0227_digital_production_instructions 1
-- P10: immutable technical instructions; budgets are never part of this DTO.
CREATE TABLE digital_instruction_documents (
 production_order_id uuid PRIMARY KEY REFERENCES digital_production_orders(production_order_id),
 version integer NOT NULL CHECK(version>0), order_version integer NOT NULL,
 document jsonb NOT NULL, source_round integer,
 updated_by uuid NOT NULL REFERENCES app_users(id), updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 published_version integer
);

-- source 0227_digital_production_instructions 2
CREATE TABLE digital_instruction_versions (
 production_order_id uuid NOT NULL REFERENCES digital_production_orders(production_order_id),
 version integer NOT NULL, order_version integer NOT NULL, document jsonb NOT NULL,
 order_snapshot jsonb NOT NULL, source_round integer,
 published_by uuid NOT NULL REFERENCES app_users(id), published_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(production_order_id,version)
);

-- source 0227_digital_production_instructions 3
CREATE TRIGGER digital_instruction_versions_immutable BEFORE UPDATE OR DELETE ON digital_instruction_versions
 FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0227_digital_production_instructions 4
CREATE TABLE digital_instruction_attachment_bindings (
 production_order_id uuid NOT NULL REFERENCES digital_production_orders(production_order_id),
 attachment_id uuid NOT NULL REFERENCES attachments(attachment_id),
 PRIMARY KEY(production_order_id,attachment_id)
);

-- source 0227_digital_production_instructions 5
CREATE TRIGGER digital_instruction_attachments_immutable BEFORE UPDATE OR DELETE ON digital_instruction_attachment_bindings
 FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0227_digital_production_instructions 6
CREATE TABLE digital_instruction_date_requests (
 request_id uuid PRIMARY KEY, production_order_id uuid NOT NULL REFERENCES digital_production_orders(production_order_id),
 order_version integer NOT NULL, old_date date, new_date date NOT NULL, reason text NOT NULL,
 requested_by uuid NOT NULL REFERENCES app_users(id), requested_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- source 0227_digital_production_instructions 7
CREATE TABLE digital_instruction_date_decisions (
 request_id uuid PRIMARY KEY REFERENCES digital_instruction_date_requests(request_id),
 approved boolean NOT NULL, decided_by uuid NOT NULL REFERENCES app_users(id), decided_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- source 0227_digital_production_instructions 8
CREATE TRIGGER digital_instruction_dates_immutable BEFORE UPDATE OR DELETE ON digital_instruction_date_requests
 FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0227_digital_production_instructions 9
CREATE TRIGGER digital_instruction_decisions_immutable BEFORE UPDATE OR DELETE ON digital_instruction_date_decisions
 FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0227_digital_production_instructions 10
ALTER TABLE digital_production_notification_events ADD COLUMN instruction_order_id uuid REFERENCES digital_production_orders(production_order_id);

-- source 0227_digital_production_instructions 11
ALTER TABLE digital_production_notification_events DROP CONSTRAINT digital_notification_one_target;

-- source 0227_digital_production_instructions 12
ALTER TABLE digital_production_notification_events ADD CONSTRAINT digital_notification_one_target CHECK(num_nonnulls(task_id,todo_id,development_source_id,instruction_order_id)=1);

-- source 0227_digital_production_instructions 13
CREATE TABLE digital_instruction_notices (
 event_id uuid PRIMARY KEY REFERENCES digital_production_notification_events(event_id),
 version integer, title text NOT NULL
);

-- source 0228_digital_bulk_preparation 1
CREATE TABLE digital_bulk_dispatch (
 production_order_id uuid PRIMARY KEY REFERENCES digital_production_orders(production_order_id),
 version integer NOT NULL DEFAULT 1 CHECK(version>0),
 pattern_worker_id uuid REFERENCES app_users(id), warehouse_worker_id uuid REFERENCES app_users(id), cutting_worker_id uuid REFERENCES app_users(id),
 changed_by uuid NOT NULL REFERENCES app_users(id), changed_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- source 0228_digital_bulk_preparation 2
CREATE TABLE digital_bulk_preparations (
 preparation_id uuid PRIMARY KEY,
 production_order_id uuid NOT NULL REFERENCES digital_production_orders(production_order_id),
 instruction_version integer NOT NULL,
 approval_snapshot_id uuid NOT NULL REFERENCES sourcing_approval_snapshots(sourcing_approval_snapshot_id),
 source_id uuid NOT NULL REFERENCES digital_production_sources(source_id),source_round integer NOT NULL CHECK(source_round>0),
 preshrink text NOT NULL CHECK(preshrink IN ('需要预缩','无需预缩')),
 created_by uuid NOT NULL REFERENCES app_users(id),created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 FOREIGN KEY(production_order_id,instruction_version) REFERENCES digital_instruction_versions(production_order_id,version),
 UNIQUE(production_order_id,instruction_version,source_round)
);

-- source 0228_digital_bulk_preparation 3
CREATE TABLE digital_bulk_preparation_facts (
 fact_id uuid PRIMARY KEY, preparation_id uuid NOT NULL REFERENCES digital_bulk_preparations(preparation_id),
 kind text NOT NULL CHECK(kind IN ('纸样完成','唛架完成','预缩完成','无需预缩','纸样派交')),
 task_id uuid REFERENCES digital_production_tasks(task_id),actor_id uuid NOT NULL REFERENCES app_users(id),
 recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(preparation_id,kind)
);

-- source 0228_digital_bulk_preparation 4
CREATE TRIGGER digital_bulk_preparation_immutable BEFORE UPDATE OR DELETE ON digital_bulk_preparations FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0228_digital_bulk_preparation 5
CREATE TRIGGER digital_bulk_preparation_fact_immutable BEFORE UPDATE OR DELETE ON digital_bulk_preparation_facts FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0228_digital_bulk_preparation 6
-- New approved/prepared digital orders may cut using their stable temporary identity.
-- Legacy formal-number and all image/audit/quantity safeguards remain unchanged.
CREATE OR REPLACE FUNCTION guard_cutting_record_creation()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  event operation_events%ROWTYPE;
  source_formal_style text;
  source_active boolean;
  attachment_count integer;
  distinct_attachment_count integer;
BEGIN
  SELECT * INTO event FROM operation_events WHERE event_id=NEW.operation_event_id;
  SELECT line.formal_style_no,source_case.deleted_at IS NULL
  INTO source_formal_style,source_active
  FROM cutting_orders cutting
  JOIN sourcing_cases source_case
    ON source_case.sourcing_case_id=cutting.sourcing_case_id
  JOIN current_sourcing_case_lines line
    ON line.sourcing_case_id=cutting.sourcing_case_id
   AND line.position=cutting.sourcing_line_position
  WHERE cutting.cutting_order_id=NEW.cutting_order_id;

  IF source_active IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'cutting record requires active source case'
      USING ERRCODE='23514';
  END IF;

  IF cardinality(NEW.attachment_ids) NOT BETWEEN 1 AND 3 THEN
    RAISE EXCEPTION 'cutting record requires between one and three cutting sheet images'
      USING ERRCODE='23514';
  END IF;

  SELECT count(*),count(DISTINCT ids.attachment_id)
  INTO attachment_count,distinct_attachment_count
  FROM unnest(NEW.attachment_ids) AS ids(attachment_id);

  IF attachment_count<>distinct_attachment_count THEN
    RAISE EXCEPTION 'cutting sheet images cannot be duplicated'
      USING ERRCODE='23505';
  END IF;

  SELECT count(*) INTO attachment_count
  FROM attachments attachment
  WHERE attachment.attachment_id=ANY(NEW.attachment_ids)
    AND attachment.status='ready'
    AND attachment.uploaded_by=NEW.recorded_by
    AND attachment.entity_type IS NULL
    AND attachment.entity_id IS NULL
    AND attachment.mime_type IN ('image/jpeg','image/png','image/webp');

  IF attachment_count<>cardinality(NEW.attachment_ids) THEN
    RAISE EXCEPTION 'cutting sheet images must be ready owned unbound images'
      USING ERRCODE='23514';
  END IF;

  IF event.event_id IS NULL
    OR event.action<>'cutting.record.create'
    OR event.entity_type<>'cutting_order'
    OR event.entity_id<>NEW.cutting_order_id::text
    OR event.actor_id<>NEW.recorded_by
    OR event.request_id<>NEW.request_id
    OR event.authorization_capability<>'cutting:records:create'
    OR NOT (
      event.actor_roles @> ARRAY['root_superuser']::text[]
      OR event.actor_roles @> ARRAY['cutting_supervisor']::text[]
      OR event.actor_roles @> ARRAY['cutting_worker']::text[]
    )
    OR (event.after_state->>'pieceCount')::numeric IS DISTINCT FROM NEW.piece_count
    OR (event.after_state->>'actualCutCount')::numeric IS DISTINCT FROM NEW.actual_cut_count
    OR event.after_state->'attachmentIds' IS DISTINCT FROM to_jsonb(NEW.attachment_ids)
  THEN
    RAISE EXCEPTION 'cutting record requires matching authorized audit'
      USING ERRCODE='55000';
  END IF;

  IF (source_formal_style IS NULL OR btrim(source_formal_style)='') AND NOT EXISTS(
    SELECT 1 FROM cutting_orders c JOIN sourcing_cases s USING(sourcing_case_id)
    JOIN digital_production_child_links l ON l.module='sourcing' AND l.child_id=c.sourcing_case_id
    JOIN digital_instruction_documents d ON d.production_order_id=l.production_order_id
    JOIN digital_bulk_preparations p ON p.production_order_id=l.production_order_id AND p.instruction_version=d.published_version
    JOIN digital_production_tasks t ON t.route_instance_id=p.preparation_id
    WHERE c.cutting_order_id=NEW.cutting_order_id AND s.workflow_generation='digital_production_v1'
      AND t.node_key IN ('bulk_cutting','bulk_cutting_external') AND t.state='ready'
  ) THEN
    RAISE EXCEPTION 'cutting record requires current formal style number'
      USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;

-- source 0229_digital_bulk_cutting 2
CREATE TABLE digital_bulk_cutting_completions(
 preparation_id uuid PRIMARY KEY REFERENCES digital_bulk_preparations(preparation_id),
 production_order_id uuid NOT NULL REFERENCES digital_production_orders(production_order_id),
 task_id uuid NOT NULL UNIQUE REFERENCES digital_production_tasks(task_id),
 completed_by uuid NOT NULL REFERENCES app_users(id),completed_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- source 0229_digital_bulk_cutting 3
CREATE TRIGGER digital_bulk_cutting_completion_immutable BEFORE UPDATE OR DELETE ON digital_bulk_cutting_completions FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0229_digital_bulk_cutting 4
CREATE OR REPLACE FUNCTION guard_cutting_record_creation()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  event operation_events%ROWTYPE;
  source_formal_style text;
  source_active boolean;
  attachment_count integer;
  distinct_attachment_count integer;
BEGIN
  SELECT * INTO event FROM operation_events WHERE event_id=NEW.operation_event_id;
  SELECT line.formal_style_no,source_case.deleted_at IS NULL
  INTO source_formal_style,source_active
  FROM cutting_orders cutting
  JOIN sourcing_cases source_case
    ON source_case.sourcing_case_id=cutting.sourcing_case_id
  JOIN current_sourcing_case_lines line
    ON line.sourcing_case_id=cutting.sourcing_case_id
   AND line.position=cutting.sourcing_line_position
  WHERE cutting.cutting_order_id=NEW.cutting_order_id;

  IF source_active IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'cutting record requires active source case'
      USING ERRCODE='23514';
  END IF;

  IF cardinality(NEW.attachment_ids) NOT BETWEEN 1 AND 3 THEN
    RAISE EXCEPTION 'cutting record requires between one and three cutting sheet images'
      USING ERRCODE='23514';
  END IF;

  SELECT count(*),count(DISTINCT ids.attachment_id)
  INTO attachment_count,distinct_attachment_count
  FROM unnest(NEW.attachment_ids) AS ids(attachment_id);

  IF attachment_count<>distinct_attachment_count THEN
    RAISE EXCEPTION 'cutting sheet images cannot be duplicated'
      USING ERRCODE='23505';
  END IF;

  SELECT count(*) INTO attachment_count
  FROM attachments attachment
  WHERE attachment.attachment_id=ANY(NEW.attachment_ids)
    AND attachment.status='ready'
    AND attachment.uploaded_by=NEW.recorded_by
    AND attachment.entity_type IS NULL
    AND attachment.entity_id IS NULL
    AND attachment.mime_type IN ('image/jpeg','image/png','image/webp');

  IF attachment_count<>cardinality(NEW.attachment_ids) THEN
    RAISE EXCEPTION 'cutting sheet images must be ready owned unbound images'
      USING ERRCODE='23514';
  END IF;

  IF event.event_id IS NULL
    OR event.action<>'cutting.record.create'
    OR event.entity_type<>'cutting_order'
    OR event.entity_id<>NEW.cutting_order_id::text
    OR event.actor_id<>NEW.recorded_by
    OR event.request_id<>NEW.request_id
    OR event.authorization_capability<>'cutting:records:create'
    OR NOT (
      event.actor_roles @> ARRAY['root_superuser']::text[]
      OR event.actor_roles @> ARRAY['cutting_supervisor']::text[]
      OR event.actor_roles @> ARRAY['cutting_worker']::text[]
      OR (event.actor_roles @> ARRAY['order_merchandiser']::text[] AND EXISTS(
        SELECT 1 FROM cutting_orders c JOIN sourcing_cases s USING(sourcing_case_id)
        JOIN digital_production_child_links l ON l.module='sourcing' AND l.child_id=c.sourcing_case_id
        JOIN digital_production_orders o USING(production_order_id)
        WHERE c.cutting_order_id=NEW.cutting_order_id AND s.workflow_generation='digital_production_v1'
          AND o.primary_merchandiser_id=event.actor_id
          AND (SELECT cutting_process FROM sourcing_decisions WHERE sourcing_case_id=s.sourcing_case_id ORDER BY decision_version DESC LIMIT 1)='outsourced'
      ))
    )
    OR (event.after_state->>'pieceCount')::numeric IS DISTINCT FROM NEW.piece_count
    OR (event.after_state->>'actualCutCount')::numeric IS DISTINCT FROM NEW.actual_cut_count
    OR event.after_state->'attachmentIds' IS DISTINCT FROM to_jsonb(NEW.attachment_ids)
  THEN
    RAISE EXCEPTION 'cutting record requires matching authorized audit'
      USING ERRCODE='55000';
  END IF;

  IF (source_formal_style IS NULL OR btrim(source_formal_style)='') AND NOT EXISTS(
    SELECT 1 FROM cutting_orders c JOIN sourcing_cases s USING(sourcing_case_id)
    JOIN digital_production_child_links l ON l.module='sourcing' AND l.child_id=c.sourcing_case_id
    JOIN digital_instruction_documents d ON d.production_order_id=l.production_order_id
    JOIN digital_bulk_preparations p ON p.production_order_id=l.production_order_id AND p.instruction_version=d.published_version
    JOIN digital_production_tasks t ON t.route_instance_id=p.preparation_id
    WHERE c.cutting_order_id=NEW.cutting_order_id AND s.workflow_generation='digital_production_v1'
      AND t.node_key IN ('bulk_cutting','bulk_cutting_external') AND t.state='ready'
  ) THEN
    RAISE EXCEPTION 'cutting record requires current formal style number'
      USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;

-- source 0230_digital_factory_flow 1
-- Fixed whole-order secondary/QC/dispatch flow. No receipt, stock, wage or cutting quantities.
CREATE TABLE digital_factory_routes(
 preparation_id uuid PRIMARY KEY REFERENCES digital_bulk_cutting_completions(preparation_id),
 production_order_id uuid NOT NULL UNIQUE REFERENCES digital_production_orders(production_order_id),
 secondary_craft text NOT NULL CHECK(secondary_craft IN ('无','印花','绣花','印绣花')),
 created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- source 0230_digital_factory_flow 2
CREATE TABLE digital_factory_facts(
 fact_id uuid PRIMARY KEY,preparation_id uuid NOT NULL REFERENCES digital_factory_routes(preparation_id),
 sequence integer NOT NULL CHECK(sequence>0),kind text NOT NULL CHECK(kind IN ('工艺发出','工艺回仓','工艺沟通','仓库实际发厂','船样寄出','工厂到料','到料清点')),
 payload jsonb NOT NULL,actor_id uuid NOT NULL REFERENCES app_users(id),occurred_at timestamptz,recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(preparation_id,sequence)
);

-- source 0230_digital_factory_flow 3
CREATE UNIQUE INDEX digital_factory_one_dispatch ON digital_factory_facts(preparation_id) WHERE kind='仓库实际发厂';

-- source 0230_digital_factory_flow 4
CREATE UNIQUE INDEX digital_factory_one_sample ON digital_factory_facts(preparation_id) WHERE kind='船样寄出';

-- source 0230_digital_factory_flow 5
CREATE UNIQUE INDEX digital_factory_one_count ON digital_factory_facts(preparation_id) WHERE kind='到料清点';

-- source 0230_digital_factory_flow 6
CREATE TABLE digital_factory_qc(
 check_id uuid PRIMARY KEY,sequence bigint GENERATED ALWAYS AS IDENTITY UNIQUE,preparation_id uuid NOT NULL REFERENCES digital_factory_routes(preparation_id),
 return_fact_id uuid NOT NULL REFERENCES digital_factory_facts(fact_id),line_id uuid NOT NULL REFERENCES digital_production_po_lines(line_id),
 result text NOT NULL CHECK(result IN ('合格','需处理')),problem text NOT NULL,treatment text NOT NULL,
 attachment_ids uuid[] NOT NULL DEFAULT '{}',checked_by uuid NOT NULL REFERENCES app_users(id),checked_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- source 0230_digital_factory_flow 7
CREATE TRIGGER digital_factory_route_immutable BEFORE UPDATE OR DELETE ON digital_factory_routes FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0230_digital_factory_flow 8
CREATE TRIGGER digital_factory_fact_immutable BEFORE UPDATE OR DELETE ON digital_factory_facts FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0230_digital_factory_flow 9
CREATE TRIGGER digital_factory_qc_immutable BEFORE UPDATE OR DELETE ON digital_factory_qc FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0230_digital_factory_flow 11
CREATE OR REPLACE FUNCTION guard_sourcing_production_creation() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE source_case sourcing_cases%ROWTYPE;
BEGIN
  SELECT * INTO source_case FROM sourcing_cases WHERE sourcing_case_id=NEW.sourcing_case_id FOR UPDATE;
  IF source_case.deleted_at IS NOT NULL OR NOT EXISTS (
    SELECT 1 FROM sourcing_approval_snapshots snapshot
    JOIN sourcing_contract_documents document USING(sourcing_approval_snapshot_id)
    JOIN operation_events event ON event.event_id=NEW.operation_event_id
    WHERE snapshot.sourcing_approval_snapshot_id=NEW.sourcing_approval_snapshot_id
      AND snapshot.sourcing_case_id=NEW.sourcing_case_id
      AND snapshot.sourcing_decision_id=NEW.sourcing_decision_id
      AND snapshot.decision_version=NEW.decision_version
      AND snapshot.sourcing_decision_id=(SELECT sourcing_decision_id FROM sourcing_decisions
        WHERE sourcing_case_id=NEW.sourcing_case_id ORDER BY decision_version DESC LIMIT 1)
      AND document.sourcing_contract_document_id=NEW.sourcing_contract_document_id
      AND document.status='ready' AND document.pdf_attachment_id IS NOT NULL
      AND document.contract_number=NEW.contract_number AND document.contract_version=NEW.contract_version
      AND snapshot.supplier_id=NEW.supplier_id AND snapshot.supplier_name_snapshot=NEW.supplier_name_snapshot
      AND snapshot.quantity=NEW.quantity AND snapshot.processes=NEW.processes
      AND snapshot.delivery_date IS NOT DISTINCT FROM NEW.delivery_date
      AND snapshot.gender IS NOT DISTINCT FROM NEW.gender
      AND snapshot.style_name_snapshot IS NOT DISTINCT FROM NEW.style_name_snapshot
      AND NEW.first_style_no=(SELECT style_no FROM sourcing_approval_snapshot_lines
        WHERE sourcing_approval_snapshot_id=NEW.sourcing_approval_snapshot_id ORDER BY position LIMIT 1)
      AND event.action='sourcing.production.dispatch' AND event.entity_type='sourcing_production_order'
      AND event.entity_id=NEW.production_order_id::text AND event.actor_id=NEW.dispatched_by
      AND event.authorization_capability='sourcing:contract:record'
      AND (CASE WHEN source_case.workflow_generation='digital_production_v1' THEN
        (event.actor_roles && ARRAY['root_superuser','warehouse_receiver']::text[] AND EXISTS(
          SELECT 1 FROM digital_production_child_links l JOIN digital_factory_routes r USING(production_order_id)
          JOIN digital_factory_facts f USING(preparation_id)
          WHERE l.module='sourcing' AND l.child_id=NEW.sourcing_case_id AND f.kind='仓库实际发厂'
            AND f.actor_id=event.actor_id AND f.occurred_at=NEW.dispatched_at
            AND f.payload->>'supplierId'=NEW.supplier_id::text
        )) ELSE (event.actor_roles @> ARRAY['root_superuser']::text[] OR
        (event.actor_roles @> ARRAY['order_merchandiser']::text[] AND event.actor_id=source_case.created_by)) END)
      AND event.after_state->>'contractDocumentId'=NEW.sourcing_contract_document_id::text
  ) THEN RAISE EXCEPTION 'dispatch requires current approved ready contract and authorized audit' USING ERRCODE='55000'; END IF;
  RETURN NEW;
END;
$$;

-- source 0231_digital_order_closure 1
-- Exceptions record a decision, never rewrite original quantities or financial facts.
CREATE TABLE digital_order_closures(
 production_order_id uuid PRIMARY KEY REFERENCES digital_production_orders(production_order_id),
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 2000),
 outstanding jsonb NOT NULL CHECK(jsonb_typeof(outstanding)='array'),
 source_revision text NOT NULL CHECK(source_revision ~ '^[a-f0-9]{64}$'),
 closed_by uuid NOT NULL REFERENCES app_users(id),closed_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 audit_event_id uuid NOT NULL REFERENCES audit_events(id)
);

-- source 0231_digital_order_closure 2
CREATE TRIGGER digital_order_closure_immutable BEFORE UPDATE OR DELETE ON digital_order_closures FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0231_digital_order_closure 3
CREATE FUNCTION guard_digital_special_closure() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT (access_is_root_actor(NEW.closed_by) OR EXISTS(SELECT 1 FROM app_users u JOIN user_role_assignments r ON r.user_id=u.id
  JOIN business_roles role ON role.role_code=r.role_code AND role.enabled
  WHERE u.id=NEW.closed_by AND u.enabled AND NOT coalesce((to_jsonb(u)->>'manual_access_disabled')::boolean,false)
  AND r.revoked_at IS NULL AND r.role_code='production_management'
  AND EXISTS(SELECT 1 FROM identity_mappings i WHERE i.user_id=u.id AND i.active AND i.employed)))
 OR NOT EXISTS(SELECT 1 FROM audit_events e WHERE e.id=NEW.audit_event_id AND e.actor_id=NEW.closed_by
  AND e.action='digital.order.special_close' AND e.entity_id=NEW.production_order_id::text)
 THEN RAISE EXCEPTION 'Only the active production director or Root may special-close an order' USING ERRCODE='42501';END IF;
 RETURN NEW;
END;$$;

-- source 0231_digital_order_closure 4
CREATE TRIGGER digital_special_closure_authorized BEFORE INSERT ON digital_order_closures FOR EACH ROW EXECUTE FUNCTION guard_digital_special_closure();

-- source 0232_reconcile_contract_and_digital_histories 1
-- Both original branch histories must be applied under their original identities.
-- This final marker forces deployment/backup code to recognize the unified schema
-- as a forward migration even when an Acceptance database already reached 0231.
DO $$
BEGIN
  IF to_regclass('sourcing_contract_content_overrides') IS NULL
     OR to_regprocedure('sourcing_effective_delivery_date(uuid,date,timestamp with time zone)') IS NULL
     OR to_regclass('digital_order_closures') IS NULL THEN
    RAISE EXCEPTION 'Both contract and digital production schemas are required before reconciliation';
  END IF;
END $$;

-- source 0234_receiving_packing_cutting_group 1
-- Independent cutting groups permit first packing; corrections remain Root-only.
CREATE OR REPLACE FUNCTION guard_receiving_packing_revision_insert()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE event_record operation_events%ROWTYPE; actual_roles text[]; style_key text; cutting_id uuid; operation_key text;
BEGIN
  actual_roles:=receiving_authorized_board_operator(NEW.recorded_by,'receiving:packing_manage');
  SELECT upper(btrim(style_no)),cutting_order_id INTO style_key,cutting_id
  FROM receiving_batches WHERE receiving_batch_id=NEW.receiving_batch_id AND deleted_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'packing requires an active receiving batch' USING ERRCODE='55000';
  END IF;
  -- Match the API's cutting group and legacy style locks. Same-style POs are independent.
  operation_key:=CASE WHEN cutting_id IS NULL THEN style_key ELSE 'cutting:'||cutting_id::text END;
  PERFORM pg_advisory_xact_lock(hashtext(operation_key));
  IF NOT 'root_superuser'=ANY(actual_roles) AND EXISTS (
    SELECT 1 FROM receiving_packing_revisions revision JOIN receiving_batches batch USING(receiving_batch_id)
    WHERE batch.deleted_at IS NULL AND (
      (cutting_id IS NOT NULL AND batch.cutting_order_id=cutting_id)
      OR (cutting_id IS NULL AND batch.cutting_order_id IS NULL AND upper(btrim(batch.style_no))=style_key)
    )
  ) THEN
    RAISE EXCEPTION 'only Root may correct recorded packing quantity' USING ERRCODE='42501',CONSTRAINT='receiving_packing_root_correction_only';
  END IF;
  SELECT * INTO event_record FROM operation_events event
  WHERE event.event_id=NEW.operation_event_id
    AND event.request_id=NEW.request_id
    AND event.actor_id=NEW.recorded_by
    AND event.authorization_capability='receiving:packing_manage'
    AND event.action='receiving.packing.record'
    AND event.entity_type='receiving_batch'
    AND event.entity_id=NEW.receiving_batch_id::text;
  IF event_record.event_id IS NULL
     OR (event_record.after_state->>'packingRevisionId')::uuid IS DISTINCT FROM NEW.packing_revision_id
     OR (event_record.after_state->>'packingQuantity')::bigint IS DISTINCT FROM NEW.packing_quantity
  THEN
    RAISE EXCEPTION 'packing revision requires matching trusted event' USING ERRCODE='55000';
  END IF;
  RETURN NEW;
END;
$$;

-- source 0235_factory_change_contract_content 1
-- Carry the latest manual content across a real approved factory change.
CREATE FUNCTION sourcing_contract_content_for_factory_change(document_id uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT old_content.content || jsonb_build_object(
    'partyBName',effective_content.snapshot->>'contractEntityName','partyBAddress',effective_content.snapshot->>'address',
    'partyBRepresentative',effective_content.snapshot->>'partyBRepresentative','payeeName',effective_content.snapshot->>'payeeName',
    'bankAccount',effective_content.snapshot->>'bankAccount','bankName',effective_content.snapshot->>'bankName',
    'totalQuantity',(effective_content.snapshot->>'quantity')::integer,'totalAmount',effective_content.snapshot->'totalAmount',
    'lines',(SELECT jsonb_agg(COALESCE(manual.value,line.value) || jsonb_build_object(
        'quantity',line.value->'quantity','unitPrice',line.value->'unitPrice','totalAmount',line.value->'totalAmount')
        ORDER BY (line.value->>'position')::integer)
      FROM jsonb_array_elements(effective_content.snapshot->'lines') line(value)
      LEFT JOIN LATERAL (SELECT value FROM jsonb_array_elements(old_content.content->'lines')
        WHERE value->'position'=line.value->'position') manual ON true))
  FROM sourcing_contract_documents document
  JOIN sourcing_contract_documents previous ON previous.sourcing_contract_document_id=document.revision_of
  JOIN sourcing_contract_content_overrides old_content ON old_content.sourcing_contract_document_id=previous.sourcing_contract_document_id
  CROSS JOIN LATERAL (SELECT document.approval_snapshot || COALESCE((SELECT jsonb_object_agg(field_name,field_value)
    FROM sourcing_contract_supplements WHERE sourcing_contract_document_id=document.sourcing_contract_document_id),'{}'::jsonb) AS snapshot) effective_content
  WHERE document.sourcing_contract_document_id=document_id;
$$;

-- source 0236_factory_remainder_executions 1
-- Factory allocation facts share the original production identity and quantity/report ledgers.
CREATE TABLE sourcing_production_factory_transfers (
 factory_decision_id uuid PRIMARY KEY REFERENCES sourcing_decisions(sourcing_decision_id),
 production_order_id uuid NOT NULL REFERENCES sourcing_production_orders(production_order_id),
 from_decision_id uuid NOT NULL REFERENCES sourcing_decisions(sourcing_decision_id),
 operation_event_id uuid NOT NULL UNIQUE REFERENCES operation_events(event_id),
 effective_at timestamptz NOT NULL DEFAULT statement_timestamp(),
 UNIQUE(production_order_id,from_decision_id),
 UNIQUE(production_order_id,factory_decision_id)
);

-- source 0236_factory_remainder_executions 2
CREATE TABLE sourcing_production_factory_transfer_lines (
 factory_decision_id uuid NOT NULL REFERENCES sourcing_production_factory_transfers(factory_decision_id),
 position integer NOT NULL,
 retained_quantity integer NOT NULL CHECK(retained_quantity>=0),
 transferred_quantity integer NOT NULL CHECK(transferred_quantity>=0),
 PRIMARY KEY(factory_decision_id,position)
);

-- source 0236_factory_remainder_executions 3
ALTER TABLE sourcing_production_reports ADD COLUMN factory_decision_id uuid REFERENCES sourcing_production_factory_transfers(factory_decision_id);

-- source 0236_factory_remainder_executions 4
ALTER TABLE sourcing_production_transitions ADD COLUMN factory_decision_id uuid REFERENCES sourcing_production_factory_transfers(factory_decision_id);

-- source 0236_factory_remainder_executions 5
ALTER TABLE sourcing_production_shipments ADD COLUMN factory_decision_id uuid REFERENCES sourcing_production_factory_transfers(factory_decision_id);

-- source 0236_factory_remainder_executions 6
ALTER TABLE sourcing_production_progress_snapshots ADD COLUMN factory_decision_id uuid REFERENCES sourcing_production_factory_transfers(factory_decision_id);

-- source 0236_factory_remainder_executions 7
ALTER TABLE sourcing_production_receipt_links ADD COLUMN factory_decision_id uuid REFERENCES sourcing_production_factory_transfers(factory_decision_id);

-- source 0236_factory_remainder_executions 8
ALTER TABLE sourcing_finance_reconciliations ADD COLUMN factory_decision_id uuid REFERENCES sourcing_decisions(sourcing_decision_id);

-- source 0236_factory_remainder_executions 9
-- Future facts use their write statement time after serialization, never a transaction start before a waited-on transfer.
ALTER TABLE sourcing_production_reports ALTER COLUMN created_at SET DEFAULT statement_timestamp();

-- source 0236_factory_remainder_executions 10
ALTER TABLE sourcing_production_transitions ALTER COLUMN created_at SET DEFAULT statement_timestamp();

-- source 0236_factory_remainder_executions 11
ALTER TABLE sourcing_production_shipments ALTER COLUMN created_at SET DEFAULT statement_timestamp();

-- source 0236_factory_remainder_executions 12
CREATE FUNCTION guard_sourcing_factory_finance_transition() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM sourcing_finance_reconciliations reconciliation
   WHERE reconciliation.sourcing_case_id=NEW.sourcing_case_id AND reconciliation.factory_decision_id IS NOT NULL
   AND (reconciliation.operation_event_id=NEW.operation_event_id OR
     (NEW.business_action IN ('exception_closed','exception_reopened_for_reconciliation')
      AND reconciliation.reconciliation_version=(SELECT (event.before_state->>'reconciliationVersion')::integer FROM operation_events event WHERE event_id=NEW.operation_event_id))))
 THEN RAISE EXCEPTION 'factory settlements cannot drive the current order workflow' USING ERRCODE='55000'; END IF;
 RETURN NEW;
END $$;

-- source 0236_factory_remainder_executions 13
CREATE TRIGGER sourcing_factory_finance_transition_guard BEFORE INSERT ON sourcing_case_transitions
 FOR EACH ROW EXECUTE FUNCTION guard_sourcing_factory_finance_transition();

-- source 0236_factory_remainder_executions 14
CREATE OR REPLACE VIEW effective_sourcing_production_reports AS
 SELECT DISTINCT ON(root_report_id) * FROM sourcing_production_reports ORDER BY root_report_id,revision DESC;

-- source 0236_factory_remainder_executions 15
DO $$ DECLARE constraint_name text; BEGIN
 SELECT conname INTO STRICT constraint_name FROM pg_constraint
 WHERE conrelid='sourcing_production_transitions'::regclass AND contype='u'
 AND pg_get_constraintdef(oid)='UNIQUE (production_order_id, sequence)';
 EXECUTE format('ALTER TABLE sourcing_production_transitions DROP CONSTRAINT %I',constraint_name);
END $$;

-- source 0236_factory_remainder_executions 16
ALTER TABLE sourcing_production_transitions ADD CONSTRAINT sourcing_production_factory_sequence
 UNIQUE NULLS NOT DISTINCT(production_order_id,factory_decision_id,sequence);

-- source 0236_factory_remainder_executions 17
-- A receipt references the actual factory shipment, not an arbitrary shipment of its parent.
ALTER TABLE sourcing_production_receipt_links DROP CONSTRAINT sourcing_production_receipt_links_production_order_id_fkey;

-- source 0236_factory_remainder_executions 18
ALTER TABLE sourcing_production_shipments DROP CONSTRAINT sourcing_production_shipments_pkey;

-- source 0236_factory_remainder_executions 19
ALTER TABLE sourcing_production_progress_snapshots DROP CONSTRAINT sourcing_production_progress_snapshots_pkey;

-- source 0236_factory_remainder_executions 20
ALTER TABLE sourcing_production_shipments ADD COLUMN factory_execution_key uuid GENERATED ALWAYS AS (COALESCE(factory_decision_id,production_order_id)) STORED;

-- source 0236_factory_remainder_executions 21
ALTER TABLE sourcing_production_progress_snapshots ADD COLUMN factory_execution_key uuid GENERATED ALWAYS AS (COALESCE(factory_decision_id,production_order_id)) STORED;

-- source 0236_factory_remainder_executions 22
ALTER TABLE sourcing_production_receipt_links ADD COLUMN factory_execution_key uuid GENERATED ALWAYS AS (COALESCE(factory_decision_id,production_order_id)) STORED;

-- source 0236_factory_remainder_executions 23
ALTER TABLE sourcing_production_shipments ADD PRIMARY KEY(production_order_id,factory_execution_key);

-- source 0236_factory_remainder_executions 24
ALTER TABLE sourcing_production_progress_snapshots ADD PRIMARY KEY(production_order_id,factory_execution_key);

-- source 0236_factory_remainder_executions 25
ALTER TABLE sourcing_production_receipt_links ADD CONSTRAINT sourcing_production_receipt_factory_shipment
 FOREIGN KEY(production_order_id,factory_execution_key) REFERENCES sourcing_production_shipments(production_order_id,factory_execution_key);

-- source 0236_factory_remainder_executions 26
CREATE FUNCTION sourcing_factory_execution_lines(order_id uuid,decision_id uuid,at_time timestamptz DEFAULT NULL)
RETURNS TABLE("position" integer,quantity integer,completed_quantity integer) LANGUAGE sql STABLE AS $$
 SELECT line.position,
  (COALESCE(incoming.transferred_quantity,line.quantity)-COALESCE(outgoing.transferred_quantity,0))::integer AS quantity,
  COALESCE(reports.quantity,0)::integer AS completed_quantity
 FROM sourcing_production_orders production JOIN sourcing_production_lines line USING(production_order_id)
 LEFT JOIN sourcing_production_factory_transfers transfer ON transfer.factory_decision_id=decision_id
   AND transfer.production_order_id=production.production_order_id AND (at_time IS NULL OR transfer.effective_at<=at_time)
 LEFT JOIN sourcing_production_factory_transfer_lines incoming ON incoming.factory_decision_id=transfer.factory_decision_id AND incoming.position=line.position
 LEFT JOIN sourcing_production_factory_transfers later ON later.production_order_id=production.production_order_id
   AND later.from_decision_id=decision_id AND (at_time IS NULL OR later.effective_at<=at_time)
 LEFT JOIN sourcing_production_factory_transfer_lines outgoing ON outgoing.factory_decision_id=later.factory_decision_id AND outgoing.position=line.position
 LEFT JOIN LATERAL (SELECT sum(effective.quantity) AS quantity FROM (
   SELECT DISTINCT ON(root_report_id) quantity FROM sourcing_production_reports report
   WHERE report.production_order_id=production.production_order_id AND report.position=line.position
    AND COALESCE(report.factory_decision_id,production.sourcing_decision_id)=decision_id
    AND (at_time IS NULL OR report.created_at<=at_time) ORDER BY root_report_id,revision DESC) effective) reports ON true
 WHERE production.production_order_id=order_id AND (production.sourcing_decision_id=decision_id OR transfer.factory_decision_id IS NOT NULL);
$$;

-- source 0236_factory_remainder_executions 27
CREATE FUNCTION sourcing_factory_remaining_lines(case_id uuid,decision_id uuid)
RETURNS TABLE("position" integer,planned_quantity integer,completed_quantity integer,quantity integer) LANGUAGE sql STABLE AS $$
 SELECT line.position,line.quantity,line.completed_quantity,GREATEST(line.quantity-line.completed_quantity,0)::integer
 FROM sourcing_production_orders production
 CROSS JOIN LATERAL sourcing_factory_execution_lines(production.production_order_id,decision_id) line
 WHERE production.sourcing_case_id=case_id
 UNION ALL
 SELECT line.position,line.quantity,0,line.quantity FROM current_sourcing_case_lines line
 WHERE line.sourcing_case_id=case_id AND NOT EXISTS(SELECT 1 FROM sourcing_production_orders WHERE sourcing_case_id=case_id);
$$;

-- source 0236_factory_remainder_executions 28
CREATE FUNCTION sourcing_production_factory_reporter_allowed(user_id_in uuid,order_id_in uuid,decision_id_in uuid DEFAULT NULL)
RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS(SELECT 1 FROM current_sourcing_production_reporting_scopes scope
 JOIN sourcing_production_orders production ON production.production_order_id=order_id_in
 LEFT JOIN sourcing_production_factory_transfers transfer ON transfer.factory_decision_id=decision_id_in AND transfer.production_order_id=order_id_in
 LEFT JOIN sourcing_decisions decision ON decision.sourcing_decision_id=transfer.factory_decision_id
 WHERE scope.user_id=user_id_in AND scope.active AND (decision_id_in IS NULL OR transfer.factory_decision_id IS NOT NULL)
 AND ((scope.scope_type='supplier' AND scope.scope_id=COALESCE(decision.supplier_id,production.supplier_id))
 OR (scope.scope_type='order' AND scope.scope_id=production.production_order_id)));
$$;

-- source 0236_factory_remainder_executions 29
CREATE FUNCTION guard_sourcing_factory_execution() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE production sourcing_production_orders%ROWTYPE; decision sourcing_decisions%ROWTYPE; audit operation_events%ROWTYPE;
BEGIN
 SELECT * INTO production FROM sourcing_production_orders WHERE production_order_id=NEW.production_order_id FOR UPDATE;
 SELECT * INTO decision FROM sourcing_decisions WHERE sourcing_decision_id=NEW.factory_decision_id;
 SELECT * INTO audit FROM operation_events WHERE event_id=NEW.operation_event_id;
 IF decision.sourcing_case_id IS DISTINCT FROM production.sourcing_case_id OR decision.source_type IS DISTINCT FROM 'factory_change'
 OR decision.supersedes_decision_id IS DISTINCT FROM NEW.from_decision_id OR decision.operation_event_id IS DISTINCT FROM NEW.operation_event_id
 OR audit.action IS DISTINCT FROM 'sourcing.factory_change.effective' OR audit.entity_type IS DISTINCT FROM 'sourcing_case'
 OR audit.entity_id IS DISTINCT FROM production.sourcing_case_id::text
 OR NEW.effective_at IS DISTINCT FROM statement_timestamp()
 OR NEW.from_decision_id IS DISTINCT FROM COALESCE((SELECT factory_decision_id FROM sourcing_production_factory_transfers
   WHERE production_order_id=NEW.production_order_id ORDER BY effective_at DESC LIMIT 1),production.sourcing_decision_id)
 OR NOT EXISTS(SELECT 1 FROM sourcing_approval_snapshots WHERE sourcing_decision_id=NEW.factory_decision_id)
 THEN RAISE EXCEPTION 'factory execution requires its actual approved transfer and active production source' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;

-- source 0236_factory_remainder_executions 30
CREATE TRIGGER sourcing_factory_execution_guard BEFORE INSERT ON sourcing_production_factory_transfers FOR EACH ROW EXECUTE FUNCTION guard_sourcing_factory_execution();

-- source 0236_factory_remainder_executions 31
CREATE FUNCTION guard_sourcing_factory_transfer_line() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE transfer sourcing_production_factory_transfers%ROWTYPE; expected record;
BEGIN
 SELECT * INTO transfer FROM sourcing_production_factory_transfers WHERE factory_decision_id=NEW.factory_decision_id;
 PERFORM 1 FROM sourcing_production_orders WHERE production_order_id=transfer.production_order_id FOR UPDATE;
 SELECT line.* INTO expected FROM sourcing_factory_execution_lines(transfer.production_order_id,transfer.from_decision_id) line WHERE position=NEW.position;
 -- The just inserted header has no outgoing line yet, so the source plan still includes this portion.
 IF expected.position IS NULL OR NEW.retained_quantity IS DISTINCT FROM expected.completed_quantity
 OR NEW.retained_quantity+NEW.transferred_quantity IS DISTINCT FROM expected.quantity
 OR NOT (NEW.transferred_quantity=0 OR EXISTS(SELECT 1 FROM sourcing_decision_lines line
   WHERE sourcing_decision_id=NEW.factory_decision_id AND position=NEW.position AND quantity=NEW.transferred_quantity))
 THEN RAISE EXCEPTION 'factory allocation must preserve completed quantities by stable source position' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;

-- source 0236_factory_remainder_executions 32
CREATE TRIGGER sourcing_factory_transfer_line_guard BEFORE INSERT ON sourcing_production_factory_transfer_lines FOR EACH ROW EXECUTE FUNCTION guard_sourcing_factory_transfer_line();

-- source 0236_factory_remainder_executions 33
CREATE FUNCTION guard_sourcing_factory_allocation_complete() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE transfer sourcing_production_factory_transfers%ROWTYPE;
BEGIN
 SELECT * INTO transfer FROM sourcing_production_factory_transfers WHERE factory_decision_id=NEW.factory_decision_id;
 IF (SELECT count(*) FROM sourcing_production_factory_transfer_lines WHERE factory_decision_id=transfer.factory_decision_id)
   IS DISTINCT FROM (SELECT count(*) FROM sourcing_production_lines WHERE production_order_id=transfer.production_order_id)
 OR (SELECT sum(transferred_quantity) FROM sourcing_production_factory_transfer_lines WHERE factory_decision_id=transfer.factory_decision_id)
   IS DISTINCT FROM (SELECT quantity FROM sourcing_decisions WHERE sourcing_decision_id=transfer.factory_decision_id)
 THEN RAISE EXCEPTION 'factory allocation must cover the complete original style/color identity set' USING ERRCODE='23514'; END IF;
 RETURN NULL;
END $$;

-- source 0236_factory_remainder_executions 34
CREATE CONSTRAINT TRIGGER sourcing_factory_allocation_complete AFTER INSERT ON sourcing_production_factory_transfers
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION guard_sourcing_factory_allocation_complete();

-- source 0236_factory_remainder_executions 35
DO $$ DECLARE target text; BEGIN
 FOREACH target IN ARRAY ARRAY['sourcing_production_factory_transfers','sourcing_production_factory_transfer_lines'] LOOP
 EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION reject_operation_event_mutation()',target||'_immutable',target);
 EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION reject_operation_event_mutation()',target||'_no_truncate',target);
 END LOOP;
END $$;

-- source 0236_factory_remainder_executions 36
CREATE OR REPLACE FUNCTION guard_sourcing_factory_change_request_insert()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  source_case sourcing_cases%ROWTYPE;
  current_decision sourcing_decisions%ROWTYPE;
  expected_action text;
  expected_capability text;
BEGIN
  SELECT * INTO source_case FROM sourcing_cases
  WHERE sourcing_case_id=NEW.sourcing_case_id FOR UPDATE;
  SELECT * INTO current_decision
  FROM sourcing_decisions
  WHERE sourcing_case_id=NEW.sourcing_case_id
  ORDER BY decision_version DESC LIMIT 1;
  expected_action := CASE
    WHEN NEW.initiator_role='owner_group'
      OR (NEW.initiator_role='production_management' AND NOT NEW.requires_owner_approval)
      THEN 'sourcing.factory_change.effective'
    ELSE 'sourcing.factory_change.request'
  END;
  expected_capability := CASE NEW.initiator_role
    WHEN 'order_merchandiser' THEN 'sourcing:factory_change:request'
    WHEN 'production_management' THEN 'sourcing:decision:record'
    ELSE 'sourcing:owner:approve'
  END;
  IF current_decision.sourcing_decision_id IS NULL
    OR NEW.from_decision_id<>current_decision.sourcing_decision_id
    OR NEW.proposed_supplier_id=current_decision.supplier_id
    OR NEW.proposed_quantity IS DISTINCT FROM (SELECT sum(quantity) FROM sourcing_factory_remaining_lines(NEW.sourcing_case_id,NEW.from_decision_id))
    OR NEW.proposed_total_amount IS DISTINCT FROM (SELECT sum(round(NEW.proposed_unit_price*quantity,2)) FROM sourcing_factory_remaining_lines(NEW.sourcing_case_id,NEW.from_decision_id))
    OR NEW.requires_owner_approval<>(NEW.proposed_unit_price>current_decision.unit_price)
    OR EXISTS (
      SELECT 1
      FROM sourcing_factory_change_requests existing
      WHERE existing.sourcing_case_id=NEW.sourcing_case_id
        AND NOT EXISTS (
          SELECT 1 FROM sourcing_decisions effective
          WHERE effective.source_change_request_id=existing.factory_change_request_id
        )
        AND NOT EXISTS (
          SELECT 1 FROM sourcing_factory_change_decisions rejected
          WHERE rejected.factory_change_request_id=existing.factory_change_request_id
            AND rejected.decision='rejected'
        )
    ) THEN
    RAISE EXCEPTION 'factory change must replace the current effective decision'
      USING ERRCODE='23514';
  END IF;
  PERFORM sourcing_require_active_factory(
    NEW.proposed_supplier_id,
    NEW.proposed_supplier_code_snapshot,
    NEW.proposed_supplier_name_snapshot
  );
  PERFORM sourcing_require_operation_event(
    NEW.operation_event_id,NEW.request_id,NEW.requested_by,
    expected_action,expected_capability,
    NEW.sourcing_case_id,NEW.change_reason
  );
  RETURN NEW;
END;
$$;

-- source 0236_factory_remainder_executions 37
CREATE OR REPLACE FUNCTION guard_sourcing_decision_insert()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  source_case sourcing_cases%ROWTYPE;
  current_quote sourcing_ie_quotes%ROWTYPE;
  previous_decision sourcing_decisions%ROWTYPE;
  previous_owner_decision sourcing_owner_decisions%ROWTYPE;
  source_change sourcing_factory_change_requests%ROWTYPE;
  source_verification sourcing_factory_change_decisions%ROWTYPE;
BEGIN
  PERFORM 1 FROM sourcing_cases WHERE sourcing_case_id=NEW.sourcing_case_id FOR UPDATE;
  SELECT * INTO source_case FROM sourcing_case_facts_at(NEW.sourcing_case_id);
  IF source_case.sourcing_case_id IS NULL OR NEW.quantity IS DISTINCT FROM (CASE WHEN NEW.source_type='factory_change' THEN (SELECT sum(quantity) FROM sourcing_factory_remaining_lines(NEW.sourcing_case_id,NEW.supersedes_decision_id)) ELSE source_case.order_quantity END) THEN
    RAISE EXCEPTION 'sourcing decision quantity must match the immutable order quantity'
      USING ERRCODE='23514';
  END IF;
  PERFORM sourcing_require_active_factory(
    NEW.supplier_id,NEW.supplier_code_snapshot,NEW.supplier_name_snapshot
  );
  SELECT * INTO previous_decision
  FROM sourcing_decisions
  WHERE sourcing_case_id=NEW.sourcing_case_id
  ORDER BY decision_version DESC
  LIMIT 1;

  IF NEW.source_type IN ('initial','management_revision') THEN
    SELECT * INTO current_quote
    FROM sourcing_ie_quotes
    WHERE sourcing_case_id=NEW.sourcing_case_id
    ORDER BY quote_version DESC
    LIMIT 1;
    IF sourcing_current_status(NEW.sourcing_case_id)<>'pending_management_decision'
      OR current_quote.sourcing_ie_quote_id IS NULL
      OR NEW.source_ie_quote_id<>current_quote.sourcing_ie_quote_id THEN
      RAISE EXCEPTION 'management decision must reference the current IE quote'
        USING ERRCODE='23514';
    END IF;
    IF NEW.source_type='initial' THEN
      IF previous_decision.sourcing_decision_id IS NOT NULL
        OR NEW.decision_version<>1
        OR NEW.supersedes_decision_id IS NOT NULL THEN
        RAISE EXCEPTION 'first management decision must be version 1'
          USING ERRCODE='23514';
      END IF;
    ELSE
      SELECT * INTO previous_owner_decision
      FROM sourcing_owner_decisions
      WHERE sourcing_decision_id=previous_decision.sourcing_decision_id
        AND decision='rejected';
      IF previous_decision.sourcing_decision_id IS NULL
        OR (previous_owner_decision.sourcing_owner_decision_id IS NULL AND NOT EXISTS(
          SELECT 1 FROM sourcing_case_corrections correction JOIN sourcing_case_transitions transition
            ON transition.operation_event_id=correction.operation_event_id
          WHERE correction.sourcing_case_id=NEW.sourcing_case_id
            AND correction.corrected_at>=previous_decision.decided_at
            AND correction.corrected_at<=current_quote.quoted_at))
        OR NEW.decision_version<>previous_decision.decision_version+1
        OR NEW.supersedes_decision_id<>previous_decision.sourcing_decision_id THEN
        RAISE EXCEPTION 'management revision must supersede the owner-rejected decision'
          USING ERRCODE='23514';
      END IF;
    END IF;
    PERFORM sourcing_require_operation_event(
      NEW.operation_event_id,NEW.request_id,NEW.decided_by,
      'sourcing.management_decision.record','sourcing:decision:record',
      NEW.sourcing_case_id,NEW.decision_reason
    );
  ELSE
    IF previous_decision.sourcing_decision_id IS NULL
      OR NEW.decision_version<>previous_decision.decision_version+1
      OR NEW.supersedes_decision_id<>previous_decision.sourcing_decision_id THEN
      RAISE EXCEPTION 'factory change decision must supersede the current decision'
        USING ERRCODE='23514';
    END IF;
    SELECT * INTO source_change
    FROM sourcing_factory_change_requests
    WHERE factory_change_request_id=NEW.source_change_request_id
      AND sourcing_case_id=NEW.sourcing_case_id
      AND from_decision_id=previous_decision.sourcing_decision_id;
    SELECT * INTO source_verification
    FROM sourcing_factory_change_decisions
    WHERE factory_change_request_id=NEW.source_change_request_id
      AND decision='approved'
      AND operation_event_id=NEW.operation_event_id;
    IF source_change.factory_change_request_id IS NULL
      OR source_verification.factory_change_decision_id IS NULL
      OR (
        (source_change.requires_owner_approval OR source_change.initiator_role='owner_group')
        AND source_verification.decision_role<>'owner_group'
      )
      OR (
        NOT source_change.requires_owner_approval
        AND source_change.initiator_role<>'owner_group'
        AND source_verification.decision_role<>'production_management'
      )
      OR (NEW.supplier_id,NEW.supplier_code_snapshot,NEW.supplier_name_snapshot,
          NEW.unit_price,NEW.quantity,NEW.total_amount)
        IS DISTINCT FROM
         (source_change.proposed_supplier_id,source_change.proposed_supplier_code_snapshot,
          source_change.proposed_supplier_name_snapshot,source_change.proposed_unit_price,
          (SELECT sum(quantity) FROM sourcing_factory_remaining_lines(NEW.sourcing_case_id,NEW.supersedes_decision_id)),
          (SELECT sum(round(NEW.unit_price*quantity,2)) FROM sourcing_factory_remaining_lines(NEW.sourcing_case_id,NEW.supersedes_decision_id))) THEN
      RAISE EXCEPTION 'effective factory change must match its approved immutable request'
        USING ERRCODE='55000';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM operation_events event_row
      WHERE event_row.event_id=NEW.operation_event_id
        AND event_row.request_id=NEW.request_id
        AND event_row.actor_id=NEW.decided_by
        AND event_row.action='sourcing.factory_change.effective'
        AND event_row.authorization_capability IN (
          'sourcing:decision:record','sourcing:factory_change:verify','sourcing:owner:approve'
        )
        AND event_row.entity_type='sourcing_case'
        AND event_row.entity_id=NEW.sourcing_case_id::text
        AND event_row.reason IS NOT DISTINCT FROM NEW.decision_reason
    ) THEN
      RAISE EXCEPTION 'factory change effect requires its authorized operation event'
        USING ERRCODE='55000';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

-- source 0236_factory_remainder_executions 38
CREATE OR REPLACE FUNCTION guard_sourcing_production_report() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE prior sourcing_production_reports%ROWTYPE; current_status text; finished_on date; total bigint; limit_quantity integer;
 audit operation_events%ROWTYPE; is_root boolean;
BEGIN
 -- Use the same case, user, production lock order as factory approvals and API writes.
 PERFORM 1 FROM sourcing_cases WHERE sourcing_case_id=(SELECT sourcing_case_id FROM sourcing_production_orders WHERE production_order_id=NEW.production_order_id) FOR UPDATE;
 PERFORM 1 FROM app_users WHERE id=NEW.actor_id FOR SHARE;
 PERFORM 1 FROM sourcing_production_orders WHERE production_order_id=NEW.production_order_id FOR UPDATE;
 SELECT * INTO audit FROM operation_events WHERE event_id=NEW.operation_event_id;
 is_root := COALESCE(audit.actor_roles @> ARRAY['root_superuser']::text[],false);
 SELECT status,business_date INTO current_status,finished_on FROM sourcing_production_transitions
 WHERE production_order_id=NEW.production_order_id AND factory_decision_id IS NOT DISTINCT FROM NEW.factory_decision_id ORDER BY sequence DESC LIMIT 1;
 IF NEW.business_date>(CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Shanghai')::date
 OR NOT EXISTS(SELECT 1 FROM sourcing_production_transitions dispatch WHERE dispatch.production_order_id=NEW.production_order_id
   AND dispatch.factory_decision_id IS NOT DISTINCT FROM NEW.factory_decision_id AND dispatch.sequence=1 AND dispatch.business_date<=NEW.business_date)
 OR audit.after_state->>'factoryDecisionId' IS DISTINCT FROM NEW.factory_decision_id::text
 OR audit.actor_id IS DISTINCT FROM NEW.actor_id OR audit.entity_id IS DISTINCT FROM NEW.report_id::text
 OR audit.entity_type IS DISTINCT FROM 'sourcing_production_report'
 OR audit.after_state->>'productionOrderId' IS DISTINCT FROM NEW.production_order_id::text
 OR audit.after_state->>'rootReportId' IS DISTINCT FROM NEW.root_report_id::text
 OR (audit.after_state->>'revision')::integer IS DISTINCT FROM NEW.revision
 OR (audit.after_state->>'position')::integer IS DISTINCT FROM NEW.position
 OR (audit.after_state->>'businessDate')::date IS DISTINCT FROM NEW.business_date
 OR (audit.after_state->>'quantity')::integer IS DISTINCT FROM NEW.quantity
 OR NEW.actor_name IS DISTINCT FROM (SELECT display_name FROM app_users WHERE id=NEW.actor_id)
 OR (NEW.revision=1 AND (audit.action IS DISTINCT FROM 'sourcing.production.report' OR current_status<>'in_production'))
 OR (NEW.revision>1 AND (NOT is_root OR audit.action IS DISTINCT FROM 'sourcing.production.correct' OR audit.reason IS DISTINCT FROM NEW.reason))
 OR (NOT is_root AND (audit.authorization_capability IS DISTINCT FROM 'production-reporting'
   OR NOT (audit.actor_roles @> ARRAY['production_reporter']::text[])
   OR NOT sourcing_production_factory_reporter_allowed(NEW.actor_id,NEW.production_order_id,NEW.factory_decision_id)))
 THEN RAISE EXCEPTION 'invalid production report authorization or date/state' USING ERRCODE='55000'; END IF;
 IF NEW.revision>1 THEN
   SELECT * INTO prior FROM effective_sourcing_production_reports WHERE root_report_id=NEW.root_report_id;
   IF prior.report_id IS NULL OR prior.revision+1<>NEW.revision OR prior.production_order_id<>NEW.production_order_id
     OR prior.factory_decision_id IS DISTINCT FROM NEW.factory_decision_id OR prior.position<>NEW.position OR (current_status<>'in_production' AND NEW.business_date>
       (SELECT business_date FROM sourcing_production_transitions WHERE production_order_id=NEW.production_order_id AND factory_decision_id IS NOT DISTINCT FROM NEW.factory_decision_id AND status='production_completed'))
   THEN RAISE EXCEPTION 'correction must reference latest original report within completion date' USING ERRCODE='55000'; END IF;
 END IF;
 SELECT COALESCE(sum(quantity),0) INTO total FROM effective_sourcing_production_reports
 WHERE production_order_id=NEW.production_order_id AND position=NEW.position AND factory_decision_id IS NOT DISTINCT FROM NEW.factory_decision_id;
 SELECT line.quantity INTO limit_quantity FROM sourcing_production_orders production
 CROSS JOIN LATERAL sourcing_factory_execution_lines(production.production_order_id,COALESCE(NEW.factory_decision_id,production.sourcing_decision_id)) line
 WHERE production.production_order_id=NEW.production_order_id AND line.position=NEW.position;
 IF limit_quantity IS NULL THEN RAISE EXCEPTION 'unknown factory execution line' USING ERRCODE='23514'; END IF;
 IF total-COALESCE(prior.quantity,0)+NEW.quantity>limit_quantity THEN
   RAISE EXCEPTION 'reported quantity exceeds approved line quantity' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END; $$;

-- source 0236_factory_remainder_executions 39
CREATE OR REPLACE FUNCTION guard_sourcing_production_execution() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE audit operation_events%ROWTYPE;
BEGIN
 IF NEW.sequence=1 THEN RETURN NEW; END IF;
 PERFORM 1 FROM app_users WHERE id=NEW.actor_id FOR SHARE;
 PERFORM 1 FROM sourcing_production_orders WHERE production_order_id=NEW.production_order_id FOR UPDATE;
 SELECT * INTO audit FROM operation_events WHERE event_id=NEW.operation_event_id;
 IF NEW.business_date>(CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Shanghai')::date
 OR (NEW.status='production_completed' AND NEW.business_date<(SELECT max(business_date) FROM effective_sourcing_production_reports
   WHERE production_order_id=NEW.production_order_id AND factory_decision_id IS NOT DISTINCT FROM NEW.factory_decision_id AND quantity>0))
 OR NOT (COALESCE(audit.actor_roles @> ARRAY['root_superuser']::text[],false) OR
  (audit.authorization_capability='production-reporting' AND audit.actor_roles @> ARRAY['production_reporter']::text[]
   AND sourcing_production_factory_reporter_allowed(NEW.actor_id,NEW.production_order_id,NEW.factory_decision_id)))
 THEN RAISE EXCEPTION 'production execution requires reporter scope and valid business date' USING ERRCODE='55000'; END IF;
 RETURN NEW;
END; $$;

-- source 0236_factory_remainder_executions 40
CREATE OR REPLACE FUNCTION guard_sourcing_production_transition() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE previous sourcing_production_transitions%ROWTYPE; production sourcing_production_orders%ROWTYPE; expected_action text;
BEGIN
  SELECT * INTO production FROM sourcing_production_orders WHERE production_order_id=NEW.production_order_id FOR UPDATE;
  SELECT * INTO previous FROM sourcing_production_transitions WHERE production_order_id=NEW.production_order_id AND factory_decision_id IS NOT DISTINCT FROM NEW.factory_decision_id ORDER BY sequence DESC LIMIT 1;
  IF previous.production_transition_id IS NULL THEN
    IF NEW.factory_decision_id IS NOT NULL THEN
      IF NEW.sequence<>1 OR NEW.status<>'in_production' OR NOT EXISTS(SELECT 1 FROM sourcing_production_factory_transfers transfer
        JOIN operation_events event ON event.event_id=transfer.operation_event_id
        WHERE transfer.factory_decision_id=NEW.factory_decision_id AND transfer.production_order_id=NEW.production_order_id
          AND transfer.operation_event_id=NEW.operation_event_id AND event.actor_id=NEW.actor_id
          AND (transfer.effective_at AT TIME ZONE 'Asia/Shanghai')::date=NEW.business_date)
      THEN RAISE EXCEPTION 'new factory execution must start with its approved transfer' USING ERRCODE='23514'; END IF;
      RETURN NEW;
    END IF;
    IF NEW.sequence<>1 OR NEW.status<>'in_production' OR NEW.operation_event_id<>production.operation_event_id
      OR NEW.actor_id<>production.dispatched_by THEN
      RAISE EXCEPTION 'production must start with dispatch' USING ERRCODE='55000'; END IF;
    expected_action := 'sourcing.production.dispatch';
  ELSE
    IF NEW.sequence<>previous.sequence+1 OR NEW.business_date<previous.business_date OR NOT (
      (previous.status='in_production' AND NEW.status='production_completed') OR
      (previous.status='production_completed' AND NEW.status='shipped')) THEN
      RAISE EXCEPTION 'illegal production transition' USING ERRCODE='55000'; END IF;
    expected_action := CASE NEW.status WHEN 'production_completed' THEN 'sourcing.production.complete' ELSE 'sourcing.production.ship' END;
  END IF;
  IF NOT EXISTS(SELECT 1 FROM operation_events event WHERE event.event_id=NEW.operation_event_id
    AND event.actor_id=NEW.actor_id AND event.action=expected_action
    AND event.after_state->>'factoryDecisionId' IS NOT DISTINCT FROM NEW.factory_decision_id::text
    AND event.entity_type='sourcing_production_order' AND event.entity_id=NEW.production_order_id::text)
  THEN RAISE EXCEPTION 'production transition requires matching audit' USING ERRCODE='55000'; END IF;
  RETURN NEW;
END;
$$;

-- source 0236_factory_remainder_executions 41
CREATE OR REPLACE FUNCTION guard_sourcing_production_shipment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM sourcing_production_orders production JOIN sourcing_production_transitions transition USING(production_order_id)
   JOIN operation_events event ON event.event_id=NEW.operation_event_id
   WHERE production.production_order_id=NEW.production_order_id
     AND EXISTS(SELECT 1 FROM sourcing_style_aliases alias WHERE alias.sourcing_case_id=production.sourcing_case_id AND alias.position=1 AND alias.style_no=NEW.first_style_no)
     AND event.after_state->>'firstStyleNo'=NEW.first_style_no
     AND transition.factory_decision_id IS NOT DISTINCT FROM NEW.factory_decision_id AND transition.status='shipped' AND transition.business_date=NEW.shipped_on AND transition.actor_id=NEW.actor_id
     AND transition.operation_event_id=NEW.operation_event_id)
   OR NEW.recorded_quantity<>(SELECT COALESCE(sum(quantity),0) FROM effective_sourcing_production_reports WHERE production_order_id=NEW.production_order_id AND factory_decision_id IS NOT DISTINCT FROM NEW.factory_decision_id)
 THEN RAISE EXCEPTION 'shipment must match production shipping transition' USING ERRCODE='55000'; END IF;
 RETURN NEW;
END; $$;

-- source 0236_factory_remainder_executions 42
CREATE OR REPLACE FUNCTION capture_sourcing_production_progress() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.status='production_completed' THEN
   INSERT INTO sourcing_production_progress_snapshots(production_order_id,production_transition_id,completed_quantity,first_reported_on,last_updated_at,factory_decision_id)
   SELECT NEW.production_order_id,NEW.production_transition_id,COALESCE(sum(quantity),0)::integer,
     min(business_date) FILTER(WHERE quantity>0),max(created_at),NEW.factory_decision_id
   FROM effective_sourcing_production_reports WHERE production_order_id=NEW.production_order_id AND factory_decision_id IS NOT DISTINCT FROM NEW.factory_decision_id;
 END IF;
 RETURN NEW;
END; $$;

-- source 0236_factory_remainder_executions 43
CREATE OR REPLACE FUNCTION guard_sourcing_production_progress_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM sourcing_production_transitions transition WHERE transition.production_transition_id=NEW.production_transition_id
   AND transition.production_order_id=NEW.production_order_id AND transition.factory_decision_id IS NOT DISTINCT FROM NEW.factory_decision_id AND transition.status='production_completed')
 OR NEW.completed_quantity IS DISTINCT FROM (SELECT COALESCE(sum(quantity),0)::integer FROM effective_sourcing_production_reports WHERE production_order_id=NEW.production_order_id AND factory_decision_id IS NOT DISTINCT FROM NEW.factory_decision_id)
 OR NEW.first_reported_on IS DISTINCT FROM (SELECT min(business_date) FROM effective_sourcing_production_reports WHERE production_order_id=NEW.production_order_id AND factory_decision_id IS NOT DISTINCT FROM NEW.factory_decision_id AND quantity>0)
 OR NEW.last_updated_at IS DISTINCT FROM (SELECT max(created_at) FROM effective_sourcing_production_reports WHERE production_order_id=NEW.production_order_id AND factory_decision_id IS NOT DISTINCT FROM NEW.factory_decision_id)
 THEN RAISE EXCEPTION 'production progress snapshot must match completion facts' USING ERRCODE='55000'; END IF;
 RETURN NEW;
END; $$;

-- source 0236_factory_remainder_executions 44
CREATE OR REPLACE FUNCTION guard_sourcing_production_receipt_link()
RETURNS trigger LANGUAGE plpgsql AS $production_receipt$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM receiving_receipts receipt
    JOIN sourcing_production_shipments shipment
      ON shipment.production_order_id=NEW.production_order_id AND shipment.factory_decision_id IS NOT DISTINCT FROM NEW.factory_decision_id
    JOIN sourcing_production_factory_orders production
      ON production.production_order_id=shipment.production_order_id AND production.factory_decision_id IS NOT DISTINCT FROM shipment.factory_decision_id
    JOIN operation_events event
      ON event.event_id=NEW.operation_event_id
    WHERE receipt.receipt_id=NEW.receipt_id
      AND receipt.operation_event_id=NEW.operation_event_id
      AND (receipt.received_at AT TIME ZONE 'Asia/Shanghai')::date>=shipment.shipped_on
      AND event.action='receiving.receipt.create'
      AND event.entity_type='receiving_receipt'
      AND event.entity_id=NEW.receipt_id::text
      AND event.after_state->>'factoryDecisionId' IS NOT DISTINCT FROM NEW.factory_decision_id::text
      AND (
        (
          receipt.cutting_order_id IS NULL
          AND EXISTS(SELECT 1 FROM sourcing_factory_execution_lines(production.production_order_id,production.sourcing_decision_id) allocation WHERE allocation.position=1 AND allocation.quantity>0)
          AND EXISTS (
            SELECT 1
            FROM sourcing_style_aliases alias
            WHERE alias.sourcing_case_id=production.sourcing_case_id
              AND alias.position=1
              AND upper(btrim(alias.style_no))=upper(btrim(receipt.style_no))
          )
          AND event.after_state->>'productionOrderId'=NEW.production_order_id::text
        )
        OR
        (
          receipt.cutting_order_id IS NOT NULL
          AND event.after_state->>'cuttingOrderId'=receipt.cutting_order_id::text
          AND EXISTS (
            SELECT 1
            FROM cutting_orders cutting
            JOIN sourcing_style_aliases alias
              ON alias.sourcing_case_id=cutting.sourcing_case_id
             AND alias.position=cutting.sourcing_line_position
            WHERE cutting.cutting_order_id=receipt.cutting_order_id
              AND cutting.sourcing_case_id=production.sourcing_case_id
              AND EXISTS(SELECT 1 FROM sourcing_factory_execution_lines(production.production_order_id,production.sourcing_decision_id) allocation WHERE allocation.position=cutting.sourcing_line_position AND allocation.quantity>0)
              AND upper(btrim(alias.style_no))=upper(btrim(receipt.style_no))
          )
          AND EXISTS (
            SELECT 1
            FROM sourcing_production_pilots pilot
            WHERE pilot.supplier_id=production.supplier_id
              AND pilot.enabled=true
          )
          AND NOT EXISTS (
            SELECT 1
            FROM sourcing_production_exclusions exclusion
            WHERE exclusion.production_order_id=production.production_order_id
          )
        )
      )
  ) THEN
    RAISE EXCEPTION 'receipt link must match shipped production source and actual receipt audit'
      USING ERRCODE='55000';
  END IF;
  RETURN NEW;
END;
$production_receipt$;

-- source 0236_factory_remainder_executions 45
CREATE FUNCTION sourcing_factory_delivery_date(decision_id uuid,fallback_date date,at_time timestamptz DEFAULT NULL)
RETURNS date LANGUAGE plpgsql STABLE AS $$ DECLARE edited text; BEGIN
 SELECT content.content->>'deliveryDate' INTO edited FROM sourcing_contract_documents document LEFT JOIN sourcing_contract_content_overrides content USING(sourcing_contract_document_id)
 WHERE document.sourcing_decision_id=decision_id AND (at_time IS NULL OR document.prepared_at<=at_time) ORDER BY document.contract_version DESC LIMIT 1;
 IF edited IS NULL OR edited !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN RETURN fallback_date; END IF;
 RETURN edited::date; EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN RETURN fallback_date; END $$;

-- source 0236_factory_remainder_executions 46
-- Read-only projections preserve one production identity and the original frozen dispatch.
CREATE VIEW sourcing_production_factory_orders AS
 SELECT projected.*,execution.factory_decision_id
 FROM sourcing_production_orders original
 CROSS JOIN LATERAL (
   SELECT NULL::uuid AS factory_decision_id,original.sourcing_decision_id AS decision_id
   UNION ALL SELECT transfer.factory_decision_id,transfer.factory_decision_id
    FROM sourcing_production_factory_transfers transfer WHERE transfer.production_order_id=original.production_order_id
 ) execution
 JOIN sourcing_decisions decision ON decision.sourcing_decision_id=execution.decision_id
 JOIN sourcing_approval_snapshots approval ON approval.sourcing_decision_id=decision.sourcing_decision_id
 JOIN LATERAL (SELECT document.* FROM sourcing_contract_documents document WHERE document.sourcing_decision_id=decision.sourcing_decision_id
  ORDER BY document.contract_version DESC LIMIT 1) document ON true
 CROSS JOIN LATERAL jsonb_populate_record(NULL::sourcing_production_orders,to_jsonb(original)||jsonb_build_object(
  'sourcing_decision_id',decision.sourcing_decision_id,'sourcing_approval_snapshot_id',approval.sourcing_approval_snapshot_id,
  'decision_version',decision.decision_version,'supplier_id',approval.supplier_id,'supplier_name_snapshot',approval.supplier_name_snapshot,
  'sourcing_contract_document_id',document.sourcing_contract_document_id,'contract_number',document.contract_number,'contract_version',document.contract_version,
  'quantity',(SELECT COALESCE(sum(quantity),0) FROM sourcing_factory_execution_lines(original.production_order_id,decision.sourcing_decision_id)),
  'delivery_date',sourcing_factory_delivery_date(decision.sourcing_decision_id,approval.delivery_date)
 )) projected;

-- source 0236_factory_remainder_executions 47
CREATE FUNCTION sourcing_factory_order_status(order_id uuid,at_time timestamptz DEFAULT NULL)
RETURNS text LANGUAGE sql STABLE AS $$
 SELECT CASE min(current.sequence) WHEN 1 THEN 'in_production' WHEN 2 THEN 'production_completed' WHEN 3 THEN 'shipped' ELSE 'in_production' END
 FROM (SELECT DISTINCT ON(transition.factory_decision_id) transition.factory_decision_id,transition.sequence
  FROM sourcing_production_transitions transition WHERE transition.production_order_id=order_id AND (at_time IS NULL OR transition.created_at<=at_time)
  ORDER BY transition.factory_decision_id,transition.sequence DESC) current
 JOIN sourcing_production_orders production ON production.production_order_id=order_id
 WHERE EXISTS(SELECT 1 FROM sourcing_factory_execution_lines(order_id,COALESCE(current.factory_decision_id,production.sourcing_decision_id),at_time) line WHERE line.quantity>0);
$$;

-- source 0236_factory_remainder_executions 48
CREATE OR REPLACE FUNCTION guard_sourcing_reconciliation_insert()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  source_decision sourcing_decisions%ROWTYPE;
  source_approval sourcing_approval_snapshots%ROWTYPE;
  source_contract sourcing_contract_documents%ROWTYPE;
  previous_version integer;
  expected_action text; factory sourcing_production_factory_orders%ROWTYPE; allocated_amount numeric; audit operation_events%ROWTYPE;
BEGIN
  PERFORM 1 FROM sourcing_cases
  WHERE sourcing_case_id=NEW.sourcing_case_id FOR UPDATE;
  IF NEW.factory_decision_id IS NOT NULL THEN
    SELECT * INTO factory FROM sourcing_production_factory_orders WHERE sourcing_case_id=NEW.sourcing_case_id AND sourcing_decision_id=NEW.factory_decision_id;
    SELECT * INTO source_approval FROM sourcing_approval_snapshots WHERE sourcing_approval_snapshot_id=factory.sourcing_approval_snapshot_id;
    SELECT * INTO source_decision FROM sourcing_decisions WHERE sourcing_decision_id=NEW.factory_decision_id;
    SELECT * INTO source_contract FROM sourcing_contract_documents WHERE sourcing_contract_document_id=factory.sourcing_contract_document_id;
    SELECT COALESCE(sum(round(allocation.quantity*line.unit_price,2)),0) INTO allocated_amount
      FROM sourcing_factory_execution_lines(factory.production_order_id,NEW.factory_decision_id) allocation
      JOIN sourcing_approval_snapshot_lines line ON line.sourcing_approval_snapshot_id=factory.sourcing_approval_snapshot_id AND line.position=allocation.position;
    SELECT COALESCE(max(reconciliation_version),0) INTO previous_version FROM sourcing_finance_reconciliations WHERE sourcing_case_id=NEW.sourcing_case_id;
    SELECT * INTO audit FROM operation_events WHERE event_id=NEW.operation_event_id;
    expected_action:=CASE NEW.result WHEN 'match' THEN 'sourcing.finance.matched' ELSE 'sourcing.finance.difference' END;
    IF factory.production_order_id IS NULL OR factory.quantity<=0
     OR NOT EXISTS(SELECT 1 FROM sourcing_production_factory_transfers transfer WHERE transfer.production_order_id=factory.production_order_id)
     OR NEW.sourcing_decision_id IS DISTINCT FROM NEW.factory_decision_id OR NEW.reconciliation_version<>previous_version+1
     OR NEW.sourcing_contract_document_id IS DISTINCT FROM source_contract.sourcing_contract_document_id OR source_contract.status<>'ready'
     OR source_contract.pdf_attachment_id IS NULL OR NEW.contract_version<>source_contract.contract_version OR NEW.contract_fingerprint<>source_contract.snapshot_fingerprint
     OR NEW.actual_supplier_id<>source_approval.supplier_id OR NEW.actual_supplier_code_snapshot<>source_approval.supplier_code_snapshot OR NEW.actual_supplier_name_snapshot<>source_approval.supplier_name_snapshot
     OR NEW.actual_unit_price<>source_decision.unit_price OR NEW.actual_quantity<>factory.quantity OR NEW.actual_total_amount<>allocated_amount
     OR audit.after_state->>'factoryDecisionId' IS DISTINCT FROM NEW.factory_decision_id::text
     OR audit.after_state->>'reconciliationId' IS DISTINCT FROM NEW.sourcing_reconciliation_id::text
     OR (NEW.result='match' AND (cardinality(NEW.difference_fields)<>0 OR NEW.difference_reason IS NOT NULL))
     OR (NEW.result='difference' AND (cardinality(NEW.difference_fields)=0 OR NOT (NEW.difference_fields <@ ARRAY['supplier','unit_price','quantity','total_amount']::text[]) OR NEW.difference_reason IS NULL))
    THEN RAISE EXCEPTION 'factory reconciliation must match its actual allocated quantity, approved prices and ready contract' USING ERRCODE='23514'; END IF;
    PERFORM sourcing_require_operation_event(NEW.operation_event_id,NEW.request_id,NEW.reconciled_by,expected_action,'sourcing:finance:reconcile',NEW.sourcing_case_id,NEW.difference_reason);
    RETURN NEW;
  END IF;
  SELECT * INTO source_decision
  FROM sourcing_decisions
  WHERE sourcing_case_id=NEW.sourcing_case_id
  ORDER BY decision_version DESC LIMIT 1;
  SELECT * INTO source_approval
  FROM sourcing_approval_snapshots
  WHERE sourcing_decision_id=source_decision.sourcing_decision_id;
  SELECT * INTO source_contract
  FROM sourcing_contract_documents
  WHERE sourcing_contract_document_id=NEW.sourcing_contract_document_id;
  SELECT COALESCE(max(reconciliation_version),0) INTO previous_version
  FROM sourcing_finance_reconciliations
  WHERE sourcing_case_id=NEW.sourcing_case_id;

  IF sourcing_current_status(NEW.sourcing_case_id)<>'pending_finance_reconciliation'
    OR source_decision.sourcing_decision_id IS NULL
    OR source_approval.sourcing_approval_snapshot_id IS NULL
    OR NEW.sourcing_decision_id<>source_decision.sourcing_decision_id
    OR NEW.reconciliation_version<>previous_version+1 THEN
    RAISE EXCEPTION 'finance reconciliation must bind the current approved sourcing decision'
      USING ERRCODE='23514';
  END IF;
  IF source_contract.sourcing_contract_document_id IS NULL
    OR source_contract.status<>'ready'
    OR source_contract.sourcing_case_id<>NEW.sourcing_case_id
    OR source_contract.sourcing_approval_snapshot_id<>source_approval.sourcing_approval_snapshot_id
    OR NEW.contract_version<>source_contract.contract_version
    OR NEW.contract_fingerprint<>source_contract.snapshot_fingerprint THEN
    RAISE EXCEPTION 'finance reconciliation must bind the ready system contract PDF'
      USING ERRCODE='23514';
  END IF;
  IF NEW.actual_supplier_id<>source_approval.supplier_id
    OR NEW.actual_supplier_code_snapshot<>source_approval.supplier_code_snapshot
    OR NEW.actual_supplier_name_snapshot<>source_approval.supplier_name_snapshot
    OR NEW.actual_unit_price<>source_decision.unit_price
    OR NEW.actual_quantity<>source_approval.quantity
    OR NEW.actual_total_amount<>source_approval.total_amount THEN
    RAISE EXCEPTION 'finance facts must be copied from the immutable approval snapshot'
      USING ERRCODE='23514';
  END IF;
  IF (NEW.result='match' AND (cardinality(NEW.difference_fields)<>0 OR NEW.difference_reason IS NOT NULL))
    OR (NEW.result='difference' AND (
      cardinality(NEW.difference_fields)=0
      OR NOT (NEW.difference_fields <@ ARRAY['supplier','unit_price','quantity','total_amount']::text[])
      OR NEW.difference_reason IS NULL
    )) THEN
    RAISE EXCEPTION 'finance reconciliation declaration is invalid'
      USING ERRCODE='23514';
  END IF;

  expected_action := CASE NEW.result
    WHEN 'match' THEN 'sourcing.finance.matched'
    ELSE 'sourcing.finance.difference'
  END;
  PERFORM sourcing_require_operation_event(
    NEW.operation_event_id,NEW.request_id,NEW.reconciled_by,
    expected_action,'sourcing:finance:reconcile',
    NEW.sourcing_case_id,NEW.difference_reason
  );
  RETURN NEW;
END;
$$;

-- source 0236_factory_remainder_executions 49
CREATE OR REPLACE FUNCTION guard_sourcing_current_contract() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM sourcing_cases WHERE sourcing_case_id=NEW.sourcing_case_id FOR UPDATE;
  IF TG_TABLE_NAME='sourcing_finance_reconciliations' AND to_jsonb(NEW)->>'factory_decision_id' IS NOT NULL THEN
    IF NEW.sourcing_contract_document_id IS DISTINCT FROM (SELECT sourcing_contract_document_id FROM sourcing_contract_documents
      WHERE sourcing_case_id=NEW.sourcing_case_id AND sourcing_decision_id=(to_jsonb(NEW)->>'factory_decision_id')::uuid ORDER BY contract_version DESC LIMIT 1)
    THEN RAISE EXCEPTION 'factory reconciliation requires its latest contract revision' USING ERRCODE='55000'; END IF;
    RETURN NEW;
  END IF;
  IF NEW.sourcing_contract_document_id IS DISTINCT FROM (
    SELECT sourcing_contract_document_id FROM sourcing_contract_documents
    WHERE sourcing_case_id=NEW.sourcing_case_id ORDER BY contract_version DESC LIMIT 1
  ) THEN RAISE EXCEPTION 'operation requires latest contract revision' USING ERRCODE='55000'; END IF;
  RETURN NEW;
END; $$;

-- source 0237_digital_po_identity_dates 1
-- Prospective PO identity and two independent effective promises.
-- No legacy number/date is guessed or backfilled; immutable historical rows survive.
ALTER TABLE digital_production_po_lines
 ADD COLUMN customer_warehouse_arrival_date date,
 ADD COLUMN factory_delivery_date date,
 ADD COLUMN customer_date_version integer NOT NULL DEFAULT 0 CHECK(customer_date_version>=0),
 ADD COLUMN factory_date_version integer NOT NULL DEFAULT 0 CHECK(factory_date_version>=0),
 ADD COLUMN customer_date_source text CHECK(customer_date_source IN ('initial_po','approved_customer_change')),
 ADD COLUMN factory_date_source text CHECK(factory_date_source='approved_factory_change'),
 ADD CONSTRAINT digital_po_factory_before_customer CHECK(
   factory_delivery_date IS NULL OR customer_warehouse_arrival_date IS NULL
   OR factory_delivery_date<=customer_warehouse_arrival_date
 );

-- source 0237_digital_po_identity_dates 2
CREATE TABLE digital_po_date_changes (
 change_id uuid PRIMARY KEY,
 production_order_id uuid NOT NULL,
 line_id uuid NOT NULL,
 date_kind text NOT NULL CHECK(date_kind IN ('customer','factory')),
 old_date date, new_date date NOT NULL,
 version integer NOT NULL CHECK(version>0),
 source text NOT NULL CHECK(source IN ('initial_po','approved_customer_change','approved_factory_change')),
 approval_event_id uuid NOT NULL REFERENCES audit_events(id),
 changed_by uuid NOT NULL REFERENCES app_users(id),
 request_id text NOT NULL,
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 500),
 created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 FOREIGN KEY(production_order_id,line_id) REFERENCES digital_production_po_lines(production_order_id,line_id),
 UNIQUE(line_id,date_kind,version), UNIQUE(line_id,date_kind,approval_event_id)
);

-- source 0237_digital_po_identity_dates 3
CREATE TRIGGER digital_po_date_changes_immutable BEFORE UPDATE OR DELETE ON digital_po_date_changes
 FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0237_digital_po_identity_dates 4
CREATE TRIGGER digital_po_date_changes_no_truncate BEFORE TRUNCATE ON digital_po_date_changes
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0237_digital_po_identity_dates 5
CREATE FUNCTION guard_digital_po_number_identity() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE formal text; candidate text;
BEGIN
 PERFORM 1 FROM digital_production_orders WHERE production_order_id=NEW.production_order_id FOR UPDATE;
 formal:=COALESCE(NULLIF(btrim(NEW.formal_style_no),''),NULLIF(btrim(NEW.po_number),''));
 IF NULLIF(btrim(NEW.formal_style_no),'') IS NOT NULL AND NULLIF(btrim(NEW.po_number),'') IS NOT NULL
   AND normalize_sourcing_style_key(NEW.formal_style_no)<>normalize_sourcing_style_key(NEW.po_number) THEN
   RAISE EXCEPTION 'formal style number and PO must have one effective value' USING ERRCODE='23514';
 END IF;
 candidate:=normalize_sourcing_style_key(formal);
 IF candidate IS NOT NULL AND EXISTS(SELECT 1 FROM digital_production_po_lines line
   WHERE line.production_order_id=NEW.production_order_id AND line.line_id<>NEW.line_id
   AND candidate IN (normalize_sourcing_style_key(line.formal_style_no),normalize_sourcing_style_key(line.po_number))) THEN
   RAISE EXCEPTION 'formal PO must be unique within the same mother order' USING ERRCODE='23505';
 END IF;
 NEW.po_number:=formal; NEW.formal_style_no:=formal;
 RETURN NEW;
END;
$$;

-- source 0237_digital_po_identity_dates 6
CREATE TRIGGER digital_po_number_identity_guard BEFORE INSERT OR UPDATE OF po_number,formal_style_no ON digital_production_po_lines
 FOR EACH ROW EXECUTE FUNCTION guard_digital_po_number_identity();

-- source 0237_digital_po_identity_dates 7
CREATE FUNCTION guard_digital_po_date_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE line digital_production_po_lines%ROWTYPE; approval audit_events%ROWTYPE;
 current_date_value date; current_version integer; expected_action text;
BEGIN
 IF NEW.date_kind='factory' THEN
   PERFORM s.sourcing_case_id FROM sourcing_cases s JOIN digital_production_child_links link
     ON link.module='sourcing' AND link.child_id=s.sourcing_case_id
     WHERE link.production_order_id=NEW.production_order_id ORDER BY s.sourcing_case_id FOR UPDATE OF s;
   IF EXISTS(SELECT 1 FROM sourcing_finance_reconciliations finance JOIN digital_production_child_links link
     ON link.module='sourcing' AND link.child_id=finance.sourcing_case_id
     WHERE link.production_order_id=NEW.production_order_id) THEN
     RAISE EXCEPTION 'finance reconciliation permanently locks the factory promise' USING ERRCODE='55000';
   END IF;
 END IF;
 SELECT * INTO line FROM digital_production_po_lines WHERE line_id=NEW.line_id FOR UPDATE;
 SELECT * INTO approval FROM audit_events WHERE id=NEW.approval_event_id;
 current_date_value:=CASE NEW.date_kind WHEN 'customer' THEN line.customer_warehouse_arrival_date ELSE line.factory_delivery_date END;
 current_version:=CASE NEW.date_kind WHEN 'customer' THEN line.customer_date_version ELSE line.factory_date_version END;
 expected_action:=CASE NEW.source WHEN 'initial_po' THEN 'digital_order_created'
   WHEN 'approved_customer_change' THEN 'digital_po_customer_dates_approved' ELSE 'digital_po_factory_dates_approved' END;
 IF line.production_order_id IS DISTINCT FROM NEW.production_order_id
   OR current_date_value IS DISTINCT FROM NEW.old_date OR NEW.version<>current_version+1
   OR approval.id IS NULL OR approval.actor_id IS DISTINCT FROM NEW.changed_by
   OR approval.request_id IS DISTINCT FROM NEW.request_id OR approval.action IS DISTINCT FROM expected_action
   OR approval.entity_type IS DISTINCT FROM 'digital_production'
   OR approval.entity_id IS DISTINCT FROM NEW.production_order_id::text
   OR (NEW.date_kind='customer' AND NEW.source='approved_factory_change')
   OR (NEW.date_kind='factory' AND NEW.source<>'approved_factory_change') THEN
   RAISE EXCEPTION 'PO date changes require the current version and matching approval audit' USING ERRCODE='55000';
 END IF;
 IF NEW.source='initial_po' THEN
   IF NEW.version<>1 OR NEW.old_date IS NOT NULL OR NEW.date_kind<>'customer'
     OR NEW.new_date::text IS DISTINCT FROM COALESCE(
       approval.after_state->'lines'->(line.position-1)->>'customerWarehouseArrivalDate',
       approval.after_state->'lines'->(line.position-1)->>'deliveryDate') THEN
     RAISE EXCEPTION 'initial PO date must be explicitly recorded on this creation' USING ERRCODE='55000';
   END IF;
 ELSE
   IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(approval.after_state->'dateChanges') evidence(change)
     WHERE evidence.change->>'lineId'=NEW.line_id::text
       AND evidence.change->>'dateKind'=NEW.date_kind
       AND evidence.change->>'oldDate' IS NOT DISTINCT FROM NEW.old_date::text
       AND evidence.change->>'date'=NEW.new_date::text
       AND evidence.change->>'expectedVersion'=current_version::text) THEN
     RAISE EXCEPTION 'PO date must match the exact approved line and date' USING ERRCODE='55000';
   END IF;
 END IF;
 RETURN NEW;
END;
$$;

-- source 0237_digital_po_identity_dates 8
CREATE TRIGGER digital_po_date_changes_guard BEFORE INSERT ON digital_po_date_changes
 FOR EACH ROW EXECUTE FUNCTION guard_digital_po_date_change();

-- source 0237_digital_po_identity_dates 9
CREATE FUNCTION guard_digital_po_date_commit() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE current_version integer; current_value date;
BEGIN
 SELECT CASE NEW.date_kind WHEN 'customer' THEN customer_date_version ELSE factory_date_version END,
        CASE NEW.date_kind WHEN 'customer' THEN customer_warehouse_arrival_date ELSE factory_delivery_date END
 INTO current_version,current_value FROM digital_production_po_lines WHERE line_id=NEW.line_id;
 IF current_version IS NULL OR current_version<NEW.version
   OR (current_version=NEW.version AND current_value IS DISTINCT FROM NEW.new_date) THEN
   RAISE EXCEPTION 'appended PO date fact must become effective in the same transaction' USING ERRCODE='55000';
 END IF;
 RETURN NEW;
END;
$$;

-- source 0237_digital_po_identity_dates 10
CREATE CONSTRAINT TRIGGER digital_po_date_changes_commit AFTER INSERT ON digital_po_date_changes
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION guard_digital_po_date_commit();

-- source 0237_digital_po_identity_dates 11
CREATE FUNCTION guard_digital_po_date_effective() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='INSERT' THEN
   IF NEW.customer_warehouse_arrival_date IS NOT NULL OR NEW.factory_delivery_date IS NOT NULL
     OR NEW.customer_date_version<>0 OR NEW.factory_date_version<>0
     OR NEW.customer_date_source IS NOT NULL OR NEW.factory_date_source IS NOT NULL THEN
     RAISE EXCEPTION 'effective PO dates must be initialized by audited facts' USING ERRCODE='55000';
   END IF;
 ELSE
   IF ROW(NEW.customer_warehouse_arrival_date,NEW.customer_date_version,NEW.customer_date_source)
     IS DISTINCT FROM ROW(OLD.customer_warehouse_arrival_date,OLD.customer_date_version,OLD.customer_date_source)
     AND NOT EXISTS(SELECT 1 FROM digital_po_date_changes fact WHERE fact.line_id=NEW.line_id
       AND fact.date_kind='customer' AND fact.version=OLD.customer_date_version+1
       AND NEW.customer_date_version=fact.version AND fact.old_date IS NOT DISTINCT FROM OLD.customer_warehouse_arrival_date
       AND fact.new_date=NEW.customer_warehouse_arrival_date AND fact.source=NEW.customer_date_source) THEN
     RAISE EXCEPTION 'customer promise requires one matching appended date fact' USING ERRCODE='55000';
   END IF;
   IF ROW(NEW.factory_delivery_date,NEW.factory_date_version,NEW.factory_date_source)
     IS DISTINCT FROM ROW(OLD.factory_delivery_date,OLD.factory_date_version,OLD.factory_date_source)
     AND NOT EXISTS(SELECT 1 FROM digital_po_date_changes fact WHERE fact.line_id=NEW.line_id
       AND fact.date_kind='factory' AND fact.version=OLD.factory_date_version+1
       AND NEW.factory_date_version=fact.version AND fact.old_date IS NOT DISTINCT FROM OLD.factory_delivery_date
       AND fact.new_date=NEW.factory_delivery_date AND fact.source=NEW.factory_date_source) THEN
     RAISE EXCEPTION 'factory promise requires one matching appended date fact' USING ERRCODE='55000';
   END IF;
 END IF;
 RETURN NEW;
END;
$$;

-- source 0237_digital_po_identity_dates 12
CREATE TRIGGER digital_po_date_effective_guard BEFORE INSERT OR UPDATE ON digital_production_po_lines
 FOR EACH ROW EXECUTE FUNCTION guard_digital_po_date_effective();

-- source 0238_digital_po_customer_requests 1
-- Only future explicit PO requests use this lane; both legacy queues remain immutable history.
CREATE TABLE digital_po_customer_requests (
 request_id uuid PRIMARY KEY,
 production_order_id uuid NOT NULL REFERENCES digital_production_orders(production_order_id),
 order_version integer NOT NULL CHECK(order_version>0),
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 500),
 requested_by uuid NOT NULL REFERENCES app_users(id),
 audit_event_id uuid NOT NULL REFERENCES audit_events(id),
 requested_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(request_id,production_order_id)
);

-- source 0238_digital_po_customer_requests 2
CREATE TABLE digital_po_customer_request_lines (
 request_id uuid NOT NULL,
 production_order_id uuid NOT NULL,
 line_id uuid NOT NULL,
 old_date date,
 old_effective_date date,
 new_date date NOT NULL,
 expected_version integer NOT NULL CHECK(expected_version>=0),
 PRIMARY KEY(request_id,line_id),
 FOREIGN KEY(request_id,production_order_id) REFERENCES digital_po_customer_requests(request_id,production_order_id),
 FOREIGN KEY(production_order_id,line_id) REFERENCES digital_production_po_lines(production_order_id,line_id),
 CHECK(old_date IS DISTINCT FROM new_date)
);

-- source 0238_digital_po_customer_requests 3
CREATE TABLE digital_po_customer_decisions (
 request_id uuid PRIMARY KEY REFERENCES digital_po_customer_requests(request_id),
 approved boolean NOT NULL,
 decided_by uuid NOT NULL REFERENCES app_users(id),
 audit_event_id uuid NOT NULL REFERENCES audit_events(id),
 decided_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- source 0238_digital_po_customer_requests 4
CREATE TRIGGER digital_po_customer_requests_immutable BEFORE UPDATE OR DELETE ON digital_po_customer_requests
 FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0238_digital_po_customer_requests 5
CREATE TRIGGER digital_po_customer_requests_no_truncate BEFORE TRUNCATE ON digital_po_customer_requests
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0238_digital_po_customer_requests 6
CREATE TRIGGER digital_po_customer_request_lines_immutable BEFORE UPDATE OR DELETE ON digital_po_customer_request_lines
 FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0238_digital_po_customer_requests 7
CREATE TRIGGER digital_po_customer_request_lines_no_truncate BEFORE TRUNCATE ON digital_po_customer_request_lines
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0238_digital_po_customer_requests 8
CREATE TRIGGER digital_po_customer_decisions_immutable BEFORE UPDATE OR DELETE ON digital_po_customer_decisions
 FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0238_digital_po_customer_requests 9
CREATE TRIGGER digital_po_customer_decisions_no_truncate BEFORE TRUNCATE ON digital_po_customer_decisions
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0238_digital_po_customer_requests 10
CREATE FUNCTION guard_digital_po_customer_request_commit() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE evidence audit_events%ROWTYPE; item_count integer;
BEGIN
 SELECT * INTO evidence FROM audit_events WHERE id=NEW.audit_event_id;
 SELECT count(*) INTO item_count FROM digital_po_customer_request_lines WHERE request_id=NEW.request_id;
 IF evidence.id IS NULL OR evidence.actor_id IS DISTINCT FROM NEW.requested_by
   OR evidence.action<>'digital_po_customer_dates_requested'
   OR evidence.entity_type<>'digital_production' OR evidence.entity_id<>NEW.production_order_id::text
   OR evidence.after_state->>'requestId' IS DISTINCT FROM NEW.request_id::text
   OR evidence.after_state->>'orderVersion' IS DISTINCT FROM NEW.order_version::text
   OR evidence.after_state->>'reason' IS DISTINCT FROM NEW.reason
   OR jsonb_typeof(evidence.after_state->'changes') IS DISTINCT FROM 'array'
   OR item_count NOT BETWEEN 1 AND 50
   OR item_count IS DISTINCT FROM jsonb_array_length(evidence.after_state->'changes')
   OR EXISTS(SELECT 1 FROM digital_po_customer_request_lines line WHERE line.request_id=NEW.request_id
     AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(evidence.after_state->'changes') AS x(change)
       WHERE x.change->>'lineId'=line.line_id::text AND x.change->>'oldDate' IS NOT DISTINCT FROM line.old_date::text
         AND x.change->>'oldEffectiveDate' IS NOT DISTINCT FROM line.old_effective_date::text
         AND x.change->>'date'=line.new_date::text AND x.change->>'expectedVersion'=line.expected_version::text)) THEN
   RAISE EXCEPTION 'PO customer request must match its exact immutable audit and selected lines' USING ERRCODE='55000';
 END IF;
 RETURN NEW;
END;
$$;

-- source 0238_digital_po_customer_requests 11
CREATE CONSTRAINT TRIGGER digital_po_customer_request_commit AFTER INSERT ON digital_po_customer_requests
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION guard_digital_po_customer_request_commit();

-- source 0238_digital_po_customer_requests 12
CREATE FUNCTION guard_digital_po_customer_line_insert() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE request digital_po_customer_requests%ROWTYPE; evidence audit_events%ROWTYPE;
BEGIN
 SELECT * INTO request FROM digital_po_customer_requests WHERE request_id=NEW.request_id;
 SELECT * INTO evidence FROM audit_events WHERE id=request.audit_event_id;
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(evidence.after_state->'changes') x(change)
   WHERE x.change->>'lineId'=NEW.line_id::text AND x.change->>'oldDate' IS NOT DISTINCT FROM NEW.old_date::text
     AND x.change->>'oldEffectiveDate' IS NOT DISTINCT FROM NEW.old_effective_date::text
     AND x.change->>'date'=NEW.new_date::text AND x.change->>'expectedVersion'=NEW.expected_version::text) THEN
   RAISE EXCEPTION 'cannot append an unrequested PO to an immutable request' USING ERRCODE='55000';
 END IF;
 RETURN NEW;
END;
$$;

-- source 0238_digital_po_customer_requests 13
CREATE TRIGGER digital_po_customer_line_insert BEFORE INSERT ON digital_po_customer_request_lines
 FOR EACH ROW EXECUTE FUNCTION guard_digital_po_customer_line_insert();

-- source 0238_digital_po_customer_requests 14
CREATE FUNCTION guard_digital_po_customer_decision_commit() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE request digital_po_customer_requests%ROWTYPE; evidence audit_events%ROWTYPE;
BEGIN
 SELECT * INTO request FROM digital_po_customer_requests WHERE request_id=NEW.request_id;
 SELECT * INTO evidence FROM audit_events WHERE id=NEW.audit_event_id;
 IF evidence.id IS NULL OR evidence.actor_id IS DISTINCT FROM NEW.decided_by
   OR evidence.entity_type<>'digital_production' OR evidence.entity_id<>request.production_order_id::text
   OR evidence.after_state->>'requestId' IS DISTINCT FROM NEW.request_id::text
   OR evidence.action IS DISTINCT FROM (CASE WHEN NEW.approved THEN 'digital_po_customer_dates_approved' ELSE 'digital_po_customer_dates_rejected' END)
   OR (NEW.approved AND EXISTS(SELECT 1 FROM digital_po_customer_request_lines line WHERE line.request_id=NEW.request_id
     AND NOT EXISTS(SELECT 1 FROM digital_po_date_changes fact WHERE fact.line_id=line.line_id AND fact.date_kind='customer'
       AND fact.old_date IS NOT DISTINCT FROM line.old_date AND fact.new_date=line.new_date
       AND fact.version=line.expected_version+1 AND fact.approval_event_id=NEW.audit_event_id))) THEN
   RAISE EXCEPTION 'PO customer decision requires the matching decision audit and effective PO facts' USING ERRCODE='55000';
 END IF;
 RETURN NEW;
END;
$$;

-- source 0238_digital_po_customer_requests 15
CREATE CONSTRAINT TRIGGER digital_po_customer_decision_commit AFTER INSERT ON digital_po_customer_decisions
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION guard_digital_po_customer_decision_commit();

-- source 0239_sourcing_po_factory_dates 1
-- New digital contracts freeze each explicitly approved PO promise. No date or
-- mapping is backfilled into old documents, approvals, signatures or monitors.
CREATE OR REPLACE FUNCTION sourcing_effective_delivery_date(case_id uuid, fallback_date date, at_time timestamptz DEFAULT NULL)
RETURNS date LANGUAGE plpgsql STABLE AS $$
DECLARE edited text; earliest date;
BEGIN
  SELECT min(CASE WHEN at_time IS NULL THEN po.factory_delivery_date ELSE (
    SELECT fact.new_date FROM digital_po_date_changes fact WHERE fact.line_id=po.line_id AND fact.date_kind='factory'
      AND fact.created_at<=at_time ORDER BY fact.version DESC LIMIT 1) END) INTO earliest
  FROM digital_production_child_lines child JOIN digital_production_po_lines po USING(production_order_id,line_id)
  WHERE child.module='sourcing' AND child.child_id=case_id;
  IF earliest IS NOT NULL THEN RETURN earliest; END IF;
  SELECT content.content->>'deliveryDate' INTO edited
  FROM sourcing_contract_documents document LEFT JOIN sourcing_contract_content_overrides content USING(sourcing_contract_document_id)
  WHERE document.sourcing_case_id=case_id AND (at_time IS NULL OR document.prepared_at<=at_time)
  ORDER BY document.contract_version DESC LIMIT 1;
  IF edited IS NULL OR edited !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN RETURN fallback_date; END IF;
  RETURN edited::date;
EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN RETURN fallback_date;
END $$;

-- source 0239_sourcing_po_factory_dates 2
CREATE OR REPLACE FUNCTION sourcing_contract_content_for_factory_change(document_id uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT old_content.content || jsonb_build_object(
    'partyBName',effective_content.snapshot->>'contractEntityName','partyBAddress',effective_content.snapshot->>'address',
    'partyBRepresentative',effective_content.snapshot->>'partyBRepresentative','payeeName',effective_content.snapshot->>'payeeName',
    'bankAccount',effective_content.snapshot->>'bankAccount','bankName',effective_content.snapshot->>'bankName',
    'totalQuantity',(effective_content.snapshot->>'quantity')::integer,'totalAmount',effective_content.snapshot->'totalAmount',
    'lines',(SELECT jsonb_agg(COALESCE(manual.value,line.value) || jsonb_build_object(
        'quantity',line.value->'quantity','unitPrice',line.value->'unitPrice','totalAmount',line.value->'totalAmount')
        || CASE WHEN line.value ? 'lineId' AND line.value ? 'deliveryDate'
          THEN jsonb_build_object('lineId',line.value->'lineId','deliveryDate',line.value->'deliveryDate') ELSE '{}'::jsonb END
        ORDER BY (line.value->>'position')::integer)
      FROM jsonb_array_elements(effective_content.snapshot->'lines') line(value)
      LEFT JOIN LATERAL (SELECT value FROM jsonb_array_elements(old_content.content->'lines')
        WHERE value->'position'=line.value->'position') manual ON true))
  FROM sourcing_contract_documents document
  JOIN sourcing_contract_documents previous ON previous.sourcing_contract_document_id=document.revision_of
  JOIN sourcing_contract_content_overrides old_content ON old_content.sourcing_contract_document_id=previous.sourcing_contract_document_id
  CROSS JOIN LATERAL (SELECT document.approval_snapshot || COALESCE((SELECT jsonb_object_agg(field_name,field_value)
    FROM sourcing_contract_supplements WHERE sourcing_contract_document_id=document.sourcing_contract_document_id),'{}'::jsonb) AS snapshot) effective_content
  WHERE document.sourcing_contract_document_id=document_id;
$$;

-- source 0239_sourcing_po_factory_dates 3
CREATE FUNCTION guard_sourcing_contract_po_dates() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE case_id uuid; item jsonb; current_date_value date;
BEGIN
  SELECT sourcing_case_id INTO case_id FROM sourcing_contract_documents WHERE sourcing_contract_document_id=NEW.sourcing_contract_document_id;
  FOR item IN SELECT value FROM jsonb_array_elements(NEW.content->'lines') LOOP
    IF item ? 'lineId' THEN
      SELECT po.factory_delivery_date INTO current_date_value FROM digital_production_child_lines child
        JOIN digital_production_po_lines po USING(production_order_id,line_id)
        WHERE child.module='sourcing' AND child.child_id=case_id AND po.line_id=(item->>'lineId')::uuid;
      IF NOT FOUND OR item->>'deliveryDate' IS DISTINCT FROM current_date_value::text THEN
        RAISE EXCEPTION 'contract PO date must freeze its own effective factory promise' USING ERRCODE='23514';
      END IF;
    END IF;
  END LOOP;
  RETURN NEW;
END $$;

-- source 0239_sourcing_po_factory_dates 4
CREATE TRIGGER sourcing_contract_po_dates_guard BEFORE INSERT ON sourcing_contract_content_overrides
 FOR EACH ROW EXECUTE FUNCTION guard_sourcing_contract_po_dates();

-- source 0240_digital_merchandiser_handover 1
-- Current handling rights are separate from historical creators and approval/upload actors.
-- Only the original named primary's two native sourcing todo categories may move.
CREATE FUNCTION digital_merchandiser_todo_transfer(old_row rework_todos,new_row rework_todos)
RETURNS boolean LANGUAGE plpgsql STABLE AS $$
DECLARE event operation_events%ROWTYPE; assignment audit_events%ROWTYPE; mother digital_production_orders%ROWTYPE;
BEGIN
  IF old_row.status NOT IN ('pending','blocked_recipient') OR new_row.status<>'pending'
     OR old_row.recipient_user_id=new_row.recipient_user_id OR old_row.todo_type<>'business_action'
     OR old_row.entity_type<>'sourcing_case' OR old_row.required_role<>'order_merchandiser'
     OR old_row.route_descriptor->>'routeName'<>'sourcing_detail'
     OR old_row.route_descriptor->>'entityId' IS DISTINCT FROM old_row.entity_id
     OR NOT ((old_row.category='sourcing_contract_return' AND old_row.required_capability='sourcing:contract:record')
         OR (old_row.category='sourcing_merchandiser_correction' AND old_row.required_capability='sourcing:inquiry:create'))
     OR old_row.dedupe_key !~ ('^sourcing:'||old_row.entity_id||':(return|correction):[0-9]+$')
     OR new_row.delegation_id IS NOT NULL OR new_row.blocked_at IS NOT NULL OR new_row.blocked_reason IS NOT NULL
     OR (to_jsonb(new_row)-ARRAY['recipient_user_id','delegation_id','status','blocked_at','blocked_reason','version','updated_at'])
        IS DISTINCT FROM (to_jsonb(old_row)-ARRAY['recipient_user_id','delegation_id','status','blocked_at','blocked_reason','version','updated_at'])
  THEN RETURN false; END IF;
  SELECT * INTO event FROM operation_events WHERE event_id=nullif(current_setting('dx_rework.todo_event_id',true),'')::uuid
    AND request_id=nullif(current_setting('dx_rework.todo_request_id',true),'') AND action='todo.transfer'
    AND entity_type='rework_todo' AND entity_id=old_row.todo_id::text;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT * INTO assignment FROM audit_events WHERE id=(event.after_state->>'handoverAuditId')::uuid
    AND action='digital_primary_merchandiser_assigned' AND entity_type='digital_access'
    AND entity_id=event.after_state->>'digitalOrderId' AND actor_id=event.actor_id AND request_id=event.request_id
    AND xmin::text=(txid_current()%4294967296)::text;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT o.* INTO mother FROM digital_production_orders o
    JOIN digital_production_child_links l USING(production_order_id)
    JOIN sourcing_cases s ON s.sourcing_case_id=l.child_id
    WHERE o.production_order_id::text=assignment.entity_id AND l.module='sourcing' AND l.child_id::text=old_row.entity_id
      AND to_jsonb(s)->>'workflow_generation'='digital_production_v1';
  IF NOT FOUND OR mother.primary_merchandiser_id IS DISTINCT FROM new_row.recipient_user_id
     OR assignment.before_state->>'primary_merchandiser_id' IS DISTINCT FROM old_row.recipient_user_id::text
     OR assignment.after_state->>'merchandiserId' IS DISTINCT FROM new_row.recipient_user_id::text
     OR (assignment.after_state->>'version')::integer IS DISTINCT FROM mother.version
     OR (assignment.before_state->>'version')::integer+1 IS DISTINCT FROM mother.version
     OR event.before_state->>'recipientUserId' IS DISTINCT FROM old_row.recipient_user_id::text
     OR event.before_state->>'status' IS DISTINCT FROM old_row.status
     OR event.after_state->>'recipientUserId' IS DISTINCT FROM new_row.recipient_user_id::text
     OR event.after_state->>'status' IS DISTINCT FROM new_row.status
     OR NOT todo_user_has_direct_role(new_row.recipient_user_id,old_row.required_role,old_row.required_capability)
     OR NOT ('root_superuser'=ANY(event.actor_roles)
        OR EXISTS(SELECT 1 FROM user_role_assignments a
          JOIN business_roles r ON r.role_code=a.role_code AND r.enabled
          JOIN app_users u ON u.id=a.user_id AND u.enabled AND NOT u.manual_access_disabled
          JOIN identity_mappings i ON i.user_id=u.id AND i.active AND i.employed
          WHERE a.user_id=event.actor_id AND a.revoked_at IS NULL
            AND a.role_code IN ('owner_group','production_management') AND a.role_code=ANY(event.actor_roles)))
  THEN RETURN false; END IF;
  RETURN true;
END;
$$;

-- source 0240_digital_merchandiser_handover 2
CREATE OR REPLACE FUNCTION guard_rework_todos_update()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE allowed_actions text[]; current_event operation_events%ROWTYPE;
BEGIN
  IF digital_merchandiser_todo_transfer(OLD,NEW) THEN
    PERFORM todo_context_event(ARRAY['todo.transfer']);
    NEW.version:=OLD.version+1;
    NEW.updated_at:=CURRENT_TIMESTAMP;
    RETURN NEW;
  END IF;
  IF NEW.todo_id<>OLD.todo_id OR NEW.todo_type<>OLD.todo_type OR NEW.category<>OLD.category
     OR NEW.source_event_id<>OLD.source_event_id OR NEW.source_action<>OLD.source_action
     OR NEW.entity_type<>OLD.entity_type OR NEW.entity_id<>OLD.entity_id
     OR NEW.dedupe_key<>OLD.dedupe_key OR NEW.created_operation_event_id<>OLD.created_operation_event_id
     OR NEW.created_request_id<>OLD.created_request_id THEN
    RAISE EXCEPTION 'todo source facts are immutable' USING ERRCODE='55000';
  END IF;
  IF (NEW.recipient_user_id<>OLD.recipient_user_id OR NEW.required_role IS DISTINCT FROM OLD.required_role
      OR NEW.required_capability IS DISTINCT FROM OLD.required_capability
      OR NEW.delegation_id IS DISTINCT FROM OLD.delegation_id
      OR NEW.delegation_scope_id IS DISTINCT FROM OLD.delegation_scope_id)
     AND NOT (OLD.status='blocked_recipient' AND NEW.status='pending') THEN
    RAISE EXCEPTION 'todo recipient can only change through a blocked routing transfer'
      USING ERRCODE='55000';
  END IF;
  IF NEW.route_descriptor<>OLD.route_descriptor OR NEW.policy_key IS DISTINCT FROM OLD.policy_key
     OR NEW.due_at IS DISTINCT FROM OLD.due_at THEN
    RAISE EXCEPTION 'todo route and deadline facts are immutable after creation'
      USING ERRCODE='55000';
  END IF;
  allowed_actions := CASE
    WHEN OLD.status='pending' AND NEW.status='blocked_recipient' THEN ARRAY['todo.recipient_blocked']
    WHEN OLD.status IN ('pending','blocked_recipient') AND NEW.status='completed' THEN ARRAY['todo.complete']
    WHEN OLD.status IN ('pending','blocked_recipient') AND NEW.status='cancelled' THEN ARRAY['todo.cancel']
    WHEN OLD.status='blocked_recipient' AND NEW.status='pending' THEN ARRAY['todo.transfer']
    WHEN OLD.status=NEW.status AND NEW.status='pending'
      AND (NEW.reminder_count>OLD.reminder_count OR (NEW.escalated_at IS NOT NULL AND OLD.escalated_at IS NULL)) THEN ARRAY['todo.remind','todo.escalate']
    ELSE ARRAY[]::text[]
  END;
  IF coalesce(array_length(allowed_actions,1),0)=0 THEN
    RAISE EXCEPTION 'invalid todo state transition' USING ERRCODE='23514';
  END IF;
  current_event := todo_context_event(allowed_actions);
  IF NEW.status='completed'
     AND (NEW.completed_operation_event_id<>current_event.event_id OR NEW.completed_by<>current_event.actor_id) THEN
    RAISE EXCEPTION 'todo completion audit context mismatch' USING ERRCODE='55000';
  END IF;
  IF NEW.status='cancelled' AND NEW.cancelled_operation_event_id<>current_event.event_id THEN
    RAISE EXCEPTION 'todo cancellation audit context mismatch' USING ERRCODE='55000';
  END IF;
  IF OLD.status=NEW.status AND NEW.status='pending' THEN
    IF NEW.reminder_count>OLD.reminder_count AND current_event.action<>'todo.remind' THEN
      RAISE EXCEPTION 'todo reminder count requires todo.remind action' USING ERRCODE='55000';
    END IF;
    IF NEW.escalated_at IS NOT NULL AND OLD.escalated_at IS NULL AND current_event.action<>'todo.escalate' THEN
      RAISE EXCEPTION 'todo escalation requires todo.escalate action' USING ERRCODE='55000';
    END IF;
  END IF;
  IF OLD.status='blocked_recipient' AND NEW.status='pending' AND NOT EXISTS (
    SELECT 1 FROM todo_recipient_transfers transfer
    WHERE transfer.todo_id=NEW.todo_id
      AND transfer.from_recipient_user_id=OLD.recipient_user_id
      AND transfer.to_recipient_user_id=NEW.recipient_user_id
      AND transfer.required_role=NEW.required_role
      AND transfer.required_capability=NEW.required_capability
      AND transfer.delegation_id IS NOT DISTINCT FROM NEW.delegation_id
      AND transfer.delegation_scope_id=NEW.delegation_scope_id
      AND transfer.operation_event_id=nullif(current_setting('dx_rework.todo_event_id',true),'')::uuid
  ) THEN
    RAISE EXCEPTION 'blocked todo requires an audited routing transfer' USING ERRCODE='55000';
  END IF;
  NEW.version := OLD.version+1;
  NEW.updated_at := CURRENT_TIMESTAMP;
  RETURN NEW;
END;
$$;

-- source 0240_digital_merchandiser_handover 3
CREATE OR REPLACE FUNCTION project_todo_external_lifecycle()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  audit_event_id uuid;
  audit_request_id text;
BEGIN
  IF OLD.recipient_user_id IS DISTINCT FROM NEW.recipient_user_id
     AND ((OLD.status='blocked_recipient' AND NEW.status='pending') OR digital_merchandiser_todo_transfer(OLD,NEW))
     AND EXISTS(
       SELECT 1 FROM dingtalk_todo_external_bindings binding
       WHERE binding.todo_id=OLD.todo_id
         AND binding.recipient_user_id=OLD.recipient_user_id
         AND binding.provider_state IN ('creating','active','unknown_response')
     ) THEN
    audit_event_id := nullif(current_setting('dx_rework.todo_event_id',true),'')::uuid;
    audit_request_id := nullif(current_setting('dx_rework.todo_request_id',true),'');
    IF audit_event_id IS NULL OR audit_request_id IS NULL OR NOT EXISTS(
      SELECT 1 FROM operation_events event
      WHERE event.event_id=audit_event_id AND event.request_id=audit_request_id
        AND event.action='todo.transfer'
        AND event.entity_type='rework_todo'
        AND event.entity_id=NEW.todo_id::text
    ) THEN
      RAISE EXCEPTION 'todo external transfer projection requires trusted audit context'
        USING ERRCODE='55000';
    END IF;
    PERFORM enqueue_todo_external_delivery(
      OLD,'complete',OLD.recipient_user_id,audit_event_id,audit_request_id,
      'transfer-close:'||audit_event_id::text
    );
  END IF;

  IF OLD.status IN ('pending','blocked_recipient')
     AND NEW.status IN ('completed','cancelled')
     AND EXISTS(
       SELECT 1 FROM dingtalk_todo_external_bindings binding
       WHERE binding.todo_id=OLD.todo_id
         AND binding.recipient_user_id=OLD.recipient_user_id
         AND binding.provider_state IN ('creating','active','unknown_response')
     ) THEN
    audit_event_id := CASE NEW.status
      WHEN 'completed' THEN NEW.completed_operation_event_id
      ELSE NEW.cancelled_operation_event_id
    END;
    SELECT event.request_id INTO audit_request_id
    FROM operation_events event
    WHERE event.event_id=audit_event_id
      AND event.action=CASE NEW.status WHEN 'completed' THEN 'todo.complete' ELSE 'todo.cancel' END
      AND event.entity_type='rework_todo'
      AND event.entity_id=NEW.todo_id::text;
    IF audit_request_id IS NULL THEN
      RAISE EXCEPTION 'todo external terminal projection requires matching audit event'
        USING ERRCODE='55000';
    END IF;
    PERFORM enqueue_todo_external_delivery(
      NEW,'complete',OLD.recipient_user_id,audit_event_id,audit_request_id,
      'terminal:'||NEW.status||':'||audit_event_id::text
    );
  END IF;

  IF OLD.escalated_at IS NULL AND NEW.escalated_at IS NOT NULL
     AND NEW.status='pending'
     AND EXISTS(
       SELECT 1 FROM dingtalk_todo_external_bindings binding
       WHERE binding.todo_id=NEW.todo_id
         AND binding.recipient_user_id=NEW.recipient_user_id
         AND binding.provider_state IN ('creating','active','unknown_response')
     ) THEN
    audit_event_id := nullif(current_setting('dx_rework.todo_event_id',true),'')::uuid;
    audit_request_id := nullif(current_setting('dx_rework.todo_request_id',true),'');
    IF audit_event_id IS NULL OR audit_request_id IS NULL OR NOT EXISTS(
      SELECT 1 FROM operation_events event
      WHERE event.event_id=audit_event_id AND event.request_id=audit_request_id
        AND event.action='todo.escalate'
        AND event.entity_type='rework_todo'
        AND event.entity_id=NEW.todo_id::text
    ) THEN
      RAISE EXCEPTION 'todo external escalation projection requires trusted audit context'
        USING ERRCODE='55000';
    END IF;
    PERFORM enqueue_todo_external_delivery(
      NEW,'escalation',NEW.recipient_user_id,audit_event_id,audit_request_id,
      'escalation:'||audit_event_id::text
    );
  END IF;
  RETURN NEW;
END;
$$;

-- source 0240_digital_merchandiser_handover 4
-- Legacy sourcing keeps its original creator. Digital commands use only the canonical mother principal.
CREATE FUNCTION digital_sourcing_current_merchandiser(case_id uuid,historical_creator uuid)
RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN source.workflow_generation='digital_production_v1' THEN mother.primary_merchandiser_id ELSE historical_creator END
  FROM sourcing_cases source
  LEFT JOIN digital_production_child_links link ON link.module='sourcing' AND link.child_id=source.sourcing_case_id
  LEFT JOIN digital_production_orders mother ON mother.production_order_id=link.production_order_id
  WHERE source.sourcing_case_id=case_id;
$$;

-- source 0240_digital_merchandiser_handover 5
-- Match the original native direct role/capability and member policy, while
-- holding their live identity rows until the business transaction commits.
CREATE FUNCTION digital_sourcing_actor_can_write(candidate uuid, roles text[], capability_code text)
RETURNS boolean LANGUAGE plpgsql VOLATILE AS $$
DECLARE eligible boolean;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('digital-production-task-lifecycle-v1',0));
  PERFORM pg_advisory_xact_lock_shared(hashtextextended('member-module-owner-bindings',0));
  PERFORM 1 FROM app_users u
    JOIN user_role_assignments a ON a.user_id=u.id AND a.revoked_at IS NULL
    JOIN business_roles r ON r.role_code=a.role_code AND r.enabled
    JOIN role_capabilities c ON c.role_code=a.role_code AND c.capability=capability_code
    JOIN identity_mappings i ON i.user_id=u.id AND i.provider='dingtalk' AND i.active AND i.employed
    JOIN access_security_policy p ON p.policy_key='primary' AND p.dingtalk_corp_id=i.corp_id
    WHERE u.id=candidate AND u.enabled AND NOT u.manual_access_disabled AND a.role_code=ANY(roles)
    FOR SHARE OF u,a,r,c,i,p;
  eligible:=FOUND;
  RETURN eligible AND member_module_can_write(candidate,'sourcing') AND member_module_capability_allowed(candidate,capability_code);
END $$;

-- source 0240_digital_merchandiser_handover 6
CREATE OR REPLACE FUNCTION guard_sourcing_case_correction() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE source sourcing_cases%ROWTYPE; e operation_events%ROWTYPE;
BEGIN
 SELECT * INTO e FROM operation_events WHERE event_id=NEW.operation_event_id;
 IF NOT(e.actor_roles @> ARRAY['root_superuser']::text[]) AND EXISTS(
   SELECT 1 FROM sourcing_cases WHERE sourcing_case_id=NEW.sourcing_case_id AND workflow_generation='digital_production_v1')
   AND NOT digital_sourcing_actor_can_write(e.actor_id,ARRAY['order_merchandiser'],'sourcing:inquiry:create')
 THEN RAISE EXCEPTION 'digital correction actor is no longer eligible' USING ERRCODE='55000'; END IF;
 SELECT * INTO source FROM sourcing_cases WHERE sourcing_case_id=NEW.sourcing_case_id FOR UPDATE;
 IF source.deleted_at IS NOT NULL OR sourcing_current_status(NEW.sourcing_case_id)<>'pending_merchandiser_correction'
 OR EXISTS(SELECT 1 FROM sourcing_approval_snapshots WHERE sourcing_case_id=NEW.sourcing_case_id)
 OR NEW.correction_version<>(SELECT count(*)+1 FROM sourcing_case_corrections WHERE sourcing_case_id=NEW.sourcing_case_id)
 OR NEW.order_quantity<>(SELECT sum((value->>'quantity')::integer) FROM jsonb_array_elements(NEW.lines))
 OR EXISTS(SELECT 1 FROM jsonb_array_elements(NEW.lines) line WHERE (line->>'quantity')::integer IS NULL OR (line->>'quantity')::integer<1 OR NULLIF(btrim(line->>'color'),'') IS NULL OR (NULLIF(btrim(line->>'styleNo'),'') IS NULL AND NULLIF(btrim(line->>'alternateStyleNo'),'') IS NULL))
 OR e.after_state->>'gender' IS DISTINCT FROM NEW.gender
 OR e.after_state->>'styleName' IS DISTINCT FROM NEW.style_name_snapshot
 OR e.after_state->'attachmentIds' IS DISTINCT FROM to_jsonb(NEW.attachment_ids)
 OR NOT EXISTS(SELECT 1 FROM sourcing_style_catalog WHERE style_id=NEW.style_id AND normalized_name=lower(btrim(NEW.style_name_snapshot)))
 OR e.actor_id IS DISTINCT FROM NEW.corrected_by
 OR NOT(e.actor_roles @> ARRAY['root_superuser']::text[] OR (e.actor_roles @> ARRAY['order_merchandiser']::text[] AND digital_sourcing_current_merchandiser(NEW.sourcing_case_id,source.created_by)=NEW.corrected_by))
 OR e.after_state->'lineItems' IS DISTINCT FROM NEW.lines
 OR e.after_state->>'deliveryDate' IS DISTINCT FROM NEW.delivery_date::text
 OR e.after_state->>'estimatedCutPieceSendDate' IS DISTINCT FROM NEW.estimated_cut_piece_send_date::text
 THEN RAISE EXCEPTION 'invalid sourcing correction fact' USING ERRCODE='55000'; END IF;
 PERFORM sourcing_require_operation_event(NEW.operation_event_id,NEW.request_id,NEW.corrected_by,
 'sourcing.case.correct','sourcing:inquiry:create',NEW.sourcing_case_id,NEW.reason);
 RETURN NEW;
END $$;

-- source 0240_digital_merchandiser_handover 7
CREATE OR REPLACE FUNCTION guard_sourcing_style_revision() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE source sourcing_cases%ROWTYPE; event operation_events%ROWTYPE; entry jsonb;
BEGIN
  SELECT * INTO event FROM operation_events WHERE event_id=NEW.operation_event_id;
  IF NOT(event.actor_roles @> ARRAY['root_superuser']::text[]) AND EXISTS(
    SELECT 1 FROM sourcing_cases WHERE sourcing_case_id=NEW.sourcing_case_id AND workflow_generation='digital_production_v1')
    AND NOT (CASE WHEN event.authorization_capability='digital_production:numbers:correct' THEN
      -- This original internal audit label is not a granted capability. Check
      -- the original allowed role's real capability, without creating a new one.
      (('sample_designer'=ANY(event.actor_roles) AND digital_sourcing_actor_can_write(event.actor_id,ARRAY['sample_designer'],'pattern_room:orders:create'))
       OR ('order_merchandiser'=ANY(event.actor_roles) AND digital_sourcing_actor_can_write(event.actor_id,ARRAY['order_merchandiser'],'sourcing:inquiry:create'))
       OR ('production_management'=ANY(event.actor_roles) AND digital_sourcing_actor_can_write(event.actor_id,ARRAY['production_management'],'sourcing:decision:record'))
       OR ('owner_group'=ANY(event.actor_roles) AND digital_sourcing_actor_can_write(event.actor_id,ARRAY['owner_group'],'sourcing:owner:approve')))
      ELSE digital_sourcing_actor_can_write(event.actor_id,event.actor_roles,event.authorization_capability) END)
  THEN RAISE EXCEPTION 'digital style actor is no longer eligible' USING ERRCODE='55000'; END IF;
  SELECT * INTO source FROM sourcing_cases WHERE sourcing_case_id=NEW.sourcing_case_id FOR UPDATE;
  IF source.sourcing_case_id IS NULL OR source.deleted_at IS NOT NULL
    OR NEW.revision<>(SELECT COALESCE(max(revision),0)+1 FROM sourcing_style_revisions WHERE sourcing_case_id=NEW.sourcing_case_id)
    OR event.event_id IS NULL OR event.action<>'sourcing.styles.revise'
    OR event.entity_type<>'sourcing_case' OR event.entity_id<>NEW.sourcing_case_id::text
    OR event.actor_id<>NEW.changed_by OR event.request_id<>NEW.request_id
    OR event.after_state->'lines' IS DISTINCT FROM NEW.lines
    OR NOT (event.actor_roles @> ARRAY['root_superuser']::text[]
      OR (event.actor_roles @> ARRAY['production_management']::text[] AND event.authorization_capability='sourcing:decision:record')
      OR (event.actor_roles @> ARRAY['order_merchandiser']::text[] AND event.actor_id=digital_sourcing_current_merchandiser(NEW.sourcing_case_id,source.created_by)
        AND event.authorization_capability='sourcing:inquiry:create')
      OR (source.workflow_generation='digital_production_v1' AND event.authorization_capability='digital_production:numbers:correct' AND EXISTS(
        SELECT 1 FROM digital_production_child_links l JOIN digital_production_orders o USING(production_order_id)
        WHERE l.module='sourcing' AND l.child_id=NEW.sourcing_case_id AND (
          event.actor_roles && ARRAY['owner_group','production_management']::text[]
          OR (event.actor_roles @> ARRAY['sample_designer']::text[] AND o.created_by=event.actor_id)
          OR (event.actor_roles @> ARRAY['order_merchandiser']::text[] AND o.primary_merchandiser_id=event.actor_id)
        )
      )))
  THEN RAISE EXCEPTION 'style revision requires current version and authorized audit' USING ERRCODE='55000'; END IF;
  IF jsonb_array_length(NEW.lines)<>(SELECT count(*) FROM sourcing_case_lines_at(NEW.sourcing_case_id))
    OR (SELECT count(DISTINCT value->>'position') FROM jsonb_array_elements(NEW.lines))<>jsonb_array_length(NEW.lines)
  THEN RAISE EXCEPTION 'style revision must cover exactly the existing lines' USING ERRCODE='55000'; END IF;
  FOR entry IN SELECT value FROM jsonb_array_elements(NEW.lines) LOOP
    IF jsonb_typeof(entry)<>'object' OR entry-ARRAY['position','styleNo','alternateStyleNo']<>'{}'::jsonb
      OR NOT EXISTS(SELECT 1 FROM sourcing_case_lines_at(NEW.sourcing_case_id) WHERE position=(entry->>'position')::integer)
      OR (nullif(btrim(entry->>'styleNo'),'') IS NULL AND nullif(btrim(entry->>'alternateStyleNo'),'') IS NULL)
      OR (entry->>'styleNo' IS NOT NULL AND length(btrim(entry->>'styleNo')) NOT BETWEEN 1 AND 100)
      OR (entry->>'alternateStyleNo' IS NOT NULL AND length(btrim(entry->>'alternateStyleNo')) NOT BETWEEN 1 AND 100)
    THEN RAISE EXCEPTION 'invalid style revision line' USING ERRCODE='55000'; END IF;
  END LOOP;
  RETURN NEW;
END; $$;

-- source 0241_contract_version_review_transfer_delivery 1
-- Contract content edits respect the reviewed document version, preserving historical records.
CREATE OR REPLACE FUNCTION guard_sourcing_contract_content_creation() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE document sourcing_contract_documents%ROWTYPE; previous sourcing_contract_documents%ROWTYPE;
  event operation_events%ROWTYPE; old_content jsonb; expected jsonb; template sourcing_contract_template_versions%ROWTYPE;
BEGIN
  SELECT * INTO document FROM sourcing_contract_documents WHERE sourcing_contract_document_id=NEW.sourcing_contract_document_id;
  -- Serialize with finance reconciliation and all other order writes.
  PERFORM 1 FROM sourcing_cases WHERE sourcing_case_id=document.sourcing_case_id AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'contract order does not exist' USING ERRCODE='23514'; END IF;
  SELECT * INTO event FROM operation_events WHERE event_id=NEW.operation_event_id;
  IF event.action='sourcing.contract.schedule.publish' THEN
    IF document.information_refresh_event_id IS DISTINCT FROM event.event_id OR document.status<>'generation_pending'
      OR NOT EXISTS(SELECT 1 FROM sourcing_contract_schedule_changes change WHERE change.reserved_document_id=document.sourcing_contract_document_id
        AND change.sourcing_case_id=document.sourcing_case_id AND change.base_document_id=document.revision_of
        AND change.status='generating' AND change.content=NEW.content
        AND event.after_state->>'attemptId'=change.attempt_id::text
        AND NOT EXISTS(SELECT 1 FROM sourcing_finance_reconciliations f WHERE f.sourcing_contract_document_id=change.base_document_id))
    THEN RAISE EXCEPTION 'schedule revision may only publish exact frozen dates and number' USING ERRCODE='42501'; END IF;
    RETURN NEW;
  END IF;
  IF event.action IN ('sourcing.factory_change.effective','sourcing.owner.approve') THEN
    SELECT * INTO previous FROM sourcing_contract_documents WHERE sourcing_contract_document_id=document.revision_of;
    IF event.entity_type<>'sourcing_case' OR event.entity_id<>document.sourcing_case_id::text
      OR event.actor_id<>document.prepared_by OR document.status<>'generation_pending'
      OR document.template_version<>previous.template_version
      OR previous.sourcing_case_id IS DISTINCT FROM document.sourcing_case_id
      OR previous.sourcing_contract_document_id IS DISTINCT FROM (
        SELECT d.sourcing_contract_document_id FROM sourcing_contract_documents d
        WHERE d.sourcing_decision_id=previous.sourcing_decision_id ORDER BY d.contract_version DESC LIMIT 1)
      OR NOT EXISTS(SELECT 1 FROM sourcing_approval_snapshots snapshot
        JOIN sourcing_decisions decision ON decision.sourcing_decision_id=snapshot.sourcing_decision_id
        JOIN sourcing_factory_change_requests change ON change.factory_change_request_id=decision.source_change_request_id
        WHERE snapshot.sourcing_approval_snapshot_id=document.sourcing_approval_snapshot_id
          AND snapshot.operation_event_id=event.event_id AND snapshot.approved_by=document.prepared_by
          AND decision.sourcing_decision_id=document.sourcing_decision_id AND decision.source_type='factory_change'
          AND decision.supersedes_decision_id=previous.sourcing_decision_id AND change.from_decision_id=previous.sourcing_decision_id
          AND decision.sourcing_case_id=document.sourcing_case_id AND change.sourcing_case_id=document.sourcing_case_id)
      OR NEW.content IS DISTINCT FROM sourcing_contract_content_for_factory_change(document.sourcing_contract_document_id)
      OR NOT EXISTS(SELECT 1 FROM sourcing_contract_content_overrides WHERE sourcing_contract_document_id=document.revision_of)
    THEN RAISE EXCEPTION 'factory change may only inherit its latest approved source contract content' USING ERRCODE='42501'; END IF;
    RETURN NEW;
  END IF;
  IF event.action='sourcing.styles.revise' THEN
    SELECT * INTO previous FROM sourcing_contract_documents WHERE sourcing_contract_document_id=document.revision_of;
    IF NOT EXISTS(SELECT 1 FROM sourcing_style_revisions r WHERE r.sourcing_case_id=document.sourcing_case_id
        AND r.revision=document.identity_version AND r.operation_event_id=event.event_id AND r.changed_by=document.prepared_by)
      OR document.identity_version<=previous.identity_version
      OR document.sourcing_approval_snapshot_id IS DISTINCT FROM previous.sourcing_approval_snapshot_id
      OR document.sourcing_decision_id IS DISTINCT FROM previous.sourcing_decision_id
      OR document.status<>'generation_pending'
      OR NEW.content IS DISTINCT FROM sourcing_contract_content_for_style_revision(document.sourcing_contract_document_id)
    THEN RAISE EXCEPTION 'style revision may only carry unchanged contract content' USING ERRCODE='42501'; END IF;
    RETURN NEW;
  END IF;
  IF event.event_id IS NULL OR event.action<>'sourcing.contract.information.refresh'
    OR event.entity_type<>'sourcing_contract_document' OR event.entity_id<>document.sourcing_contract_document_id::text
    OR event.actor_id<>document.prepared_by OR document.information_refresh_event_id IS DISTINCT FROM event.event_id
    OR event.after_state->'content' IS DISTINCT FROM NEW.content OR document.status<>'generation_pending'
  THEN RAISE EXCEPTION 'contract content requires matching creation audit' USING ERRCODE='42501'; END IF;
  IF event.after_state->>'mode'='manual_content' THEN
    IF NOT event.actor_roles @> ARRAY['root_superuser']::text[] OR EXISTS(
      SELECT 1 FROM sourcing_finance_reconciliations WHERE sourcing_contract_document_id=document.revision_of
    ) THEN RAISE EXCEPTION 'only root before current contract reconciliation may edit contract content' USING ERRCODE='42501'; END IF;
  ELSIF event.after_state->>'mode'='inherit_content' THEN
    SELECT * INTO previous FROM sourcing_contract_documents WHERE sourcing_contract_document_id=document.revision_of;
    SELECT content INTO old_content FROM sourcing_contract_content_overrides WHERE sourcing_contract_document_id=document.revision_of;
    expected:=old_content || jsonb_build_object(
      'partyBName',document.approval_snapshot->>'contractEntityName','partyBAddress',document.approval_snapshot->>'address',
      'partyBRepresentative',document.approval_snapshot->>'partyBRepresentative','payeeName',document.approval_snapshot->>'payeeName',
      'bankAccount',document.approval_snapshot->>'bankAccount','bankName',document.approval_snapshot->>'bankName');
    IF document.template_version<>previous.template_version THEN
      SELECT * INTO template FROM sourcing_contract_template_versions WHERE template_version=document.template_version;
      expected:=expected || jsonb_build_object('partyAName',template.party_a_name,'partyAAddress',template.party_a_address,
        'signingPlace',template.signing_place,'terms',template.terms);
    END IF;
    IF old_content IS NULL OR NEW.content IS DISTINCT FROM expected THEN
      RAISE EXCEPTION 'supplier refresh may only carry forward existing contract content' USING ERRCODE='42501'; END IF;
  ELSE RAISE EXCEPTION 'unknown contract content operation' USING ERRCODE='42501'; END IF;
  RETURN NEW;
END $$;

-- source 0241_contract_version_review_transfer_delivery 2
-- Date proposals are immutable request facts; they become effective only with approval.
CREATE OR REPLACE FUNCTION guard_sourcing_transfer_delivery_request() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE event operation_events%ROWTYPE; source record; current_date_value date; proposed date;
BEGIN
  SELECT * INTO event FROM operation_events WHERE event_id=NEW.operation_event_id;
  IF NOT (event.after_state ? 'deliveryDate') THEN RETURN NEW; END IF;
  PERFORM 1 FROM sourcing_cases WHERE sourcing_case_id=NEW.sourcing_case_id FOR UPDATE;
  SELECT * INTO source FROM sourcing_case_facts_at(NEW.sourcing_case_id);
  current_date_value:=sourcing_effective_delivery_date(NEW.sourcing_case_id,source.delivery_date);
  proposed:=(event.after_state->>'deliveryDate')::date;
  IF event.after_state->>'baseDeliveryDate' IS DISTINCT FROM current_date_value::text
    OR proposed<sourcing_effective_send_date(NEW.sourcing_case_id,source.estimated_cut_piece_send_date) THEN
    RAISE EXCEPTION 'transfer delivery date requires the current basis and valid send date' USING ERRCODE='23514';
  END IF;
  IF proposed IS DISTINCT FROM current_date_value AND NOT (
    event.actor_roles @> ARRAY['root_superuser']::text[] OR event.actor_roles @> ARRAY['production_management']::text[]
  ) THEN RAISE EXCEPTION 'only root or production management may change transfer delivery date' USING ERRCODE='42501'; END IF;
  RETURN NEW;
END $$;

-- source 0241_contract_version_review_transfer_delivery 3
DROP TRIGGER IF EXISTS sourcing_transfer_delivery_request ON sourcing_factory_change_requests;

-- source 0241_contract_version_review_transfer_delivery 4
CREATE TRIGGER sourcing_transfer_delivery_request BEFORE INSERT ON sourcing_factory_change_requests
  FOR EACH ROW EXECUTE FUNCTION guard_sourcing_transfer_delivery_request();

-- source 0241_contract_version_review_transfer_delivery 5
CREATE OR REPLACE FUNCTION guard_sourcing_transfer_delivery_approval() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE proposal jsonb;
BEGIN
  SELECT e.after_state INTO proposal FROM sourcing_decisions d
  JOIN sourcing_factory_change_requests r ON r.factory_change_request_id=d.source_change_request_id
  JOIN operation_events e ON e.event_id=r.operation_event_id
  WHERE d.sourcing_decision_id=NEW.sourcing_decision_id AND d.source_type='factory_change';
  IF proposal ? 'deliveryDate' AND (
    NEW.delivery_date IS DISTINCT FROM (proposal->>'deliveryDate')::date
    OR NEW.delivery_date<NEW.estimated_cut_piece_send_date
  ) THEN RAISE EXCEPTION 'approved transfer delivery must match the authorized request' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;

-- source 0241_contract_version_review_transfer_delivery 6
DROP TRIGGER IF EXISTS sourcing_transfer_delivery_approval ON sourcing_approval_snapshots;

-- source 0241_contract_version_review_transfer_delivery 7
CREATE TRIGGER sourcing_transfer_delivery_approval BEFORE INSERT ON sourcing_approval_snapshots
  FOR EACH ROW EXECUTE FUNCTION guard_sourcing_transfer_delivery_approval();

-- source 0241_contract_version_review_transfer_delivery 8
-- Current and historical reads follow the associated approved contract version.
CREATE OR REPLACE FUNCTION sourcing_effective_delivery_date(case_id uuid, fallback_date date, at_time timestamptz DEFAULT NULL)
RETURNS date LANGUAGE plpgsql STABLE AS $$
DECLARE edited text; earliest date;
BEGIN
  SELECT min(CASE WHEN at_time IS NULL THEN po.factory_delivery_date ELSE (
    SELECT fact.new_date FROM digital_po_date_changes fact WHERE fact.line_id=po.line_id AND fact.date_kind='factory'
      AND fact.created_at<=at_time ORDER BY fact.version DESC LIMIT 1) END) INTO earliest
  FROM digital_production_child_lines child JOIN digital_production_po_lines po USING(production_order_id,line_id)
  WHERE child.module='sourcing' AND child.child_id=case_id;
  IF earliest IS NOT NULL THEN RETURN earliest; END IF;
  SELECT COALESCE(content.content->>'deliveryDate',document.approval_snapshot->>'deliveryDate') INTO edited
  FROM sourcing_contract_documents document LEFT JOIN sourcing_contract_content_overrides content USING(sourcing_contract_document_id)
  WHERE document.sourcing_case_id=case_id AND (at_time IS NULL OR document.prepared_at<=at_time)
  ORDER BY document.contract_version DESC LIMIT 1;
  IF edited IS NULL OR edited !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN RETURN fallback_date; END IF;
  RETURN edited::date;
EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN RETURN fallback_date;
END $$;

-- source 0241_contract_version_review_transfer_delivery 9
-- Reopen review only for an authorized new Root revision; all existing transitions stay unchanged.
DO $$ DECLARE c record; BEGIN
 FOR c IN SELECT conname,pg_get_constraintdef(oid) definition FROM pg_constraint
 WHERE conrelid='sourcing_case_transitions'::regclass AND contype='c' LOOP
  IF c.definition LIKE '%business_action%' AND c.definition NOT LIKE '%contract_content_revised%' THEN
   EXECUTE format('ALTER TABLE sourcing_case_transitions DROP CONSTRAINT %I',c.conname);
   c.definition:=replace(c.definition,'''created''::text','''created''::text, ''contract_content_revised''::text');
   EXECUTE format('ALTER TABLE sourcing_case_transitions ADD CONSTRAINT %I %s',c.conname,c.definition);
  END IF;
 END LOOP;
END $$;

-- source 0241_contract_version_review_transfer_delivery 11
CREATE OR REPLACE FUNCTION sourcing_contract_content_for_factory_change(document_id uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT old_content.content || jsonb_build_object(
    'partyBName',effective_content.snapshot->>'contractEntityName','partyBAddress',effective_content.snapshot->>'address',
    'partyBRepresentative',effective_content.snapshot->>'partyBRepresentative','payeeName',effective_content.snapshot->>'payeeName',
    'bankAccount',effective_content.snapshot->>'bankAccount','bankName',effective_content.snapshot->>'bankName',
    'deliveryDate',effective_content.snapshot->>'deliveryDate',
    'totalQuantity',(effective_content.snapshot->>'quantity')::integer,'totalAmount',effective_content.snapshot->'totalAmount',
    'lines',(SELECT jsonb_agg(COALESCE(manual.value,line.value) || jsonb_build_object(
        'quantity',line.value->'quantity','unitPrice',line.value->'unitPrice','totalAmount',line.value->'totalAmount')
        || CASE WHEN line.value ? 'lineId' AND line.value ? 'deliveryDate'
          THEN jsonb_build_object('lineId',line.value->'lineId','deliveryDate',line.value->'deliveryDate') ELSE '{}'::jsonb END
        ORDER BY (line.value->>'position')::integer)
      FROM jsonb_array_elements(effective_content.snapshot->'lines') line(value)
      LEFT JOIN LATERAL (SELECT value FROM jsonb_array_elements(old_content.content->'lines')
        WHERE value->'position'=line.value->'position') manual ON true))
  FROM sourcing_contract_documents document
  JOIN sourcing_contract_documents previous ON previous.sourcing_contract_document_id=document.revision_of
  JOIN sourcing_contract_content_overrides old_content ON old_content.sourcing_contract_document_id=previous.sourcing_contract_document_id
  CROSS JOIN LATERAL (SELECT document.approval_snapshot || COALESCE((SELECT jsonb_object_agg(field_name,field_value)
    FROM sourcing_contract_supplements WHERE sourcing_contract_document_id=document.sourcing_contract_document_id),'{}'::jsonb) AS snapshot) effective_content
  WHERE document.sourcing_contract_document_id=document_id;
$$;

-- source 0241_contract_version_review_transfer_delivery 12
-- A financial review locks its current document. A new approved transfer can
-- activate the explicitly frozen promise before its new contract is prepared.
CREATE FUNCTION sourcing_authorized_transfer_po_snapshot(audit_id uuid,po_line_id uuid,new_date date) RETURNS uuid LANGUAGE plpgsql STABLE AS $$
DECLARE audit audit_events%ROWTYPE; approved uuid;
BEGIN
 SELECT * INTO audit FROM audit_events WHERE id=audit_id;
 IF audit.action IS DISTINCT FROM 'digital_po_factory_dates_approved' OR NOT (audit.after_state ? 'sourceOperationEventId') THEN RETURN NULL; END IF;
 SELECT snapshot.sourcing_approval_snapshot_id INTO approved
 FROM operation_events source JOIN sourcing_approval_snapshots snapshot ON snapshot.operation_event_id=source.event_id
 JOIN sourcing_decisions decision ON decision.sourcing_decision_id=snapshot.sourcing_decision_id
 JOIN sourcing_factory_change_requests request ON request.factory_change_request_id=decision.source_change_request_id
 JOIN operation_events proposal ON proposal.event_id=request.operation_event_id
 JOIN digital_production_child_lines child ON child.module='sourcing' AND child.child_id=snapshot.sourcing_case_id AND child.line_id=po_line_id
 JOIN sourcing_decision_lines transferred ON transferred.sourcing_decision_id=decision.sourcing_decision_id AND transferred.position=child.child_line_key::integer
 WHERE source.event_id=(audit.after_state->>'sourceOperationEventId')::uuid
   AND source.action IN ('sourcing.factory_change.effective','sourcing.owner.approve')
   AND source.actor_id=audit.actor_id AND source.request_id=audit.request_id
   AND source.entity_type='sourcing_case' AND source.entity_id=snapshot.sourcing_case_id::text
   AND audit.after_state->>'sourcingCaseId'=snapshot.sourcing_case_id::text
   AND audit.entity_id=child.production_order_id::text
   AND decision.source_type='factory_change'
   AND decision.decision_version=(SELECT max(d.decision_version) FROM sourcing_decisions d WHERE d.sourcing_case_id=decision.sourcing_case_id)
   AND (proposal.actor_roles @> ARRAY['root_superuser']::text[] OR proposal.actor_roles @> ARRAY['production_management']::text[])
   AND proposal.after_state->>'deliveryDate'=new_date::text
   AND snapshot.delivery_date=new_date
   AND EXISTS(SELECT 1 FROM jsonb_array_elements(proposal.after_state->'transferPoDates') frozen(value)
     WHERE value->>'lineId'=po_line_id::text AND value->>'date'=new_date::text);
 RETURN approved;
END $$;

-- source 0241_contract_version_review_transfer_delivery 13
CREATE FUNCTION sourcing_po_factory_date_locked(order_id uuid,po_line_id uuid,audit_id uuid,new_date date) RETURNS boolean LANGUAGE plpgsql STABLE AS $$
DECLARE transfer_snapshot uuid;
BEGIN
 transfer_snapshot:=sourcing_authorized_transfer_po_snapshot(audit_id,po_line_id,new_date);
 RETURN EXISTS(SELECT 1 FROM digital_production_child_lines child
   JOIN LATERAL (SELECT d.sourcing_contract_document_id,d.sourcing_approval_snapshot_id FROM sourcing_contract_documents d
     WHERE d.sourcing_case_id=child.child_id ORDER BY d.contract_version DESC LIMIT 1) current_document ON true
   JOIN sourcing_finance_reconciliations finance ON finance.sourcing_contract_document_id=current_document.sourcing_contract_document_id
   WHERE child.module='sourcing' AND child.production_order_id=order_id AND child.line_id=po_line_id
     AND (transfer_snapshot IS NULL OR current_document.sourcing_approval_snapshot_id=transfer_snapshot
       OR child.child_id IS DISTINCT FROM (SELECT sourcing_case_id FROM sourcing_approval_snapshots WHERE sourcing_approval_snapshot_id=transfer_snapshot)));
END $$;

-- source 0241_contract_version_review_transfer_delivery 14
CREATE OR REPLACE FUNCTION guard_digital_po_date_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE line digital_production_po_lines%ROWTYPE; approval audit_events%ROWTYPE;
 current_date_value date; current_version integer; expected_action text;
BEGIN
 IF NEW.date_kind='factory' THEN
   PERFORM s.sourcing_case_id FROM sourcing_cases s JOIN digital_production_child_links link
     ON link.module='sourcing' AND link.child_id=s.sourcing_case_id
     WHERE link.production_order_id=NEW.production_order_id ORDER BY s.sourcing_case_id FOR UPDATE OF s;
   IF sourcing_po_factory_date_locked(NEW.production_order_id,NEW.line_id,NEW.approval_event_id,NEW.new_date) THEN
     RAISE EXCEPTION 'current contract finance reconciliation locks the factory promise' USING ERRCODE='55000';
   END IF;
 END IF;
 SELECT * INTO line FROM digital_production_po_lines WHERE line_id=NEW.line_id FOR UPDATE;
 SELECT * INTO approval FROM audit_events WHERE id=NEW.approval_event_id;
 current_date_value:=CASE NEW.date_kind WHEN 'customer' THEN line.customer_warehouse_arrival_date ELSE line.factory_delivery_date END;
 current_version:=CASE NEW.date_kind WHEN 'customer' THEN line.customer_date_version ELSE line.factory_date_version END;
 expected_action:=CASE NEW.source WHEN 'initial_po' THEN 'digital_order_created'
   WHEN 'approved_customer_change' THEN 'digital_po_customer_dates_approved' ELSE 'digital_po_factory_dates_approved' END;
 IF line.production_order_id IS DISTINCT FROM NEW.production_order_id
   OR current_date_value IS DISTINCT FROM NEW.old_date OR NEW.version<>current_version+1
   OR approval.id IS NULL OR approval.actor_id IS DISTINCT FROM NEW.changed_by
   OR approval.request_id IS DISTINCT FROM NEW.request_id OR approval.action IS DISTINCT FROM expected_action
   OR approval.entity_type IS DISTINCT FROM 'digital_production'
   OR approval.entity_id IS DISTINCT FROM NEW.production_order_id::text
   OR (NEW.date_kind='customer' AND NEW.source='approved_factory_change')
   OR (NEW.date_kind='factory' AND NEW.source<>'approved_factory_change') THEN
   RAISE EXCEPTION 'PO date changes require the current version and matching approval audit' USING ERRCODE='55000';
 END IF;
 IF NEW.source='initial_po' THEN
   IF NEW.version<>1 OR NEW.old_date IS NOT NULL OR NEW.date_kind<>'customer'
     OR NEW.new_date::text IS DISTINCT FROM COALESCE(
       approval.after_state->'lines'->(line.position-1)->>'customerWarehouseArrivalDate',
       approval.after_state->'lines'->(line.position-1)->>'deliveryDate') THEN
     RAISE EXCEPTION 'initial PO date must be explicitly recorded on this creation' USING ERRCODE='55000';
   END IF;
 ELSE
   IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(approval.after_state->'dateChanges') evidence(change)
     WHERE evidence.change->>'lineId'=NEW.line_id::text
       AND evidence.change->>'dateKind'=NEW.date_kind
       AND evidence.change->>'oldDate' IS NOT DISTINCT FROM NEW.old_date::text
       AND evidence.change->>'date'=NEW.new_date::text
       AND evidence.change->>'expectedVersion'=current_version::text) THEN
     RAISE EXCEPTION 'PO date must match the exact approved line and date' USING ERRCODE='55000';
   END IF;
 END IF;
 RETURN NEW;
END;
$$;

-- source 0241_contract_version_review_transfer_delivery 15
-- Manual edits preserve the template actually applied; only explicit refresh advances it.
CREATE OR REPLACE FUNCTION guard_sourcing_contract_information_refresh() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE previous sourcing_contract_documents%ROWTYPE; event operation_events%ROWTYPE;
  creator uuid; returned boolean; fields text[]:=ARRAY['supplierName','supplierCode','address','contractEntityName','partyBRepresentative','payeeName','bankAccount','bankName'];
BEGIN
  IF TG_OP='UPDATE' THEN
    IF NEW.information_revision<>OLD.information_revision OR NEW.information_refresh_event_id IS DISTINCT FROM OLD.information_refresh_event_id THEN
      RAISE EXCEPTION 'contract supplier revision is immutable' USING ERRCODE='55000';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.information_revision=0 AND NEW.information_refresh_event_id IS NULL THEN RETURN NEW; END IF;
  SELECT created_by INTO creator FROM sourcing_cases WHERE sourcing_case_id=NEW.sourcing_case_id AND deleted_at IS NULL FOR UPDATE;
  PERFORM 1 FROM sourcing_contract_return_monitors WHERE sourcing_case_id=NEW.sourcing_case_id FOR UPDATE;
  returned:=EXISTS(SELECT 1 FROM sourcing_contract_return_submissions WHERE sourcing_case_id=NEW.sourcing_case_id);
  SELECT * INTO previous FROM sourcing_contract_documents WHERE sourcing_case_id=NEW.sourcing_case_id ORDER BY contract_version DESC LIMIT 1;
  SELECT * INTO event FROM operation_events WHERE event_id=NEW.information_refresh_event_id;
  IF event.action='sourcing.contract.schedule.publish' THEN
    IF NOT EXISTS(SELECT 1 FROM sourcing_contract_schedule_changes change
      WHERE change.reserved_document_id=NEW.sourcing_contract_document_id AND change.status='generating'
        AND change.sourcing_case_id=NEW.sourcing_case_id AND change.base_document_id=previous.sourcing_contract_document_id
        AND change.reserved_number=NEW.contract_number AND event.entity_type='sourcing_case' AND event.entity_id=NEW.sourcing_case_id::text
        AND event.actor_id=NEW.prepared_by AND event.actor_roles @> ARRAY['production_management']::text[]
        AND event.authorization_capability='sourcing:decision:record' AND sourcing_schedule_actor_can_write(event.actor_id)
        AND event.reason=change.reason AND event.after_state->>'scheduleId'=change.schedule_change_id::text
        AND event.after_state->>'attemptId'=change.attempt_id::text
        AND sourcing_schedule_basis_current(change.sourcing_case_id,change.base_document_id,change.base_fingerprint))
      OR NEW.revision_of IS DISTINCT FROM previous.sourcing_contract_document_id
      OR NEW.information_revision<>previous.information_revision+1 OR NEW.contract_version<>previous.contract_version+1
      OR (NEW.sourcing_approval_snapshot_id,NEW.sourcing_decision_id,NEW.identity_version,NEW.template_version,NEW.approval_snapshot)
         IS DISTINCT FROM (previous.sourcing_approval_snapshot_id,previous.sourcing_decision_id,previous.identity_version,previous.template_version,previous.approval_snapshot)
      OR NEW.status<>'generation_pending' OR cardinality(NEW.missing_fields)<>0
    THEN RAISE EXCEPTION 'schedule publication must use the reserved current contract and original template' USING ERRCODE='42501'; END IF;
    RETURN NEW;
  END IF;
  IF creator IS NULL OR previous.sourcing_contract_document_id IS NULL OR event.event_id IS NULL
    OR event.action<>'sourcing.contract.information.refresh' OR event.entity_type<>'sourcing_contract_document'
    OR event.entity_id<>NEW.sourcing_contract_document_id::text OR event.actor_id<>NEW.prepared_by
    OR event.before_state->>'documentId' IS DISTINCT FROM previous.sourcing_contract_document_id::text
    OR event.after_state->'supplierValues' IS DISTINCT FROM (
      SELECT jsonb_object_agg(key,value) FROM jsonb_each(NEW.approval_snapshot) WHERE key=ANY(fields))
    OR NOT (event.actor_roles @> ARRAY['root_superuser']::text[] OR (NOT returned AND (
      event.actor_roles @> ARRAY['production_management']::text[] AND event.authorization_capability='sourcing:decision:record'
      OR event.actor_roles @> ARRAY['order_merchandiser']::text[] AND event.actor_id=creator AND event.authorization_capability='sourcing:contract:record')))
    OR NEW.revision_of IS DISTINCT FROM previous.sourcing_contract_document_id
    OR NEW.information_revision<>previous.information_revision+1 OR NEW.contract_version<>previous.contract_version+1
    OR NEW.sourcing_approval_snapshot_id<>previous.sourcing_approval_snapshot_id
    OR NEW.sourcing_decision_id<>previous.sourcing_decision_id OR NEW.identity_version<>previous.identity_version
    OR (event.after_state->>'mode'='manual_content' AND (
      NOT event.actor_roles @> ARRAY['root_superuser']::text[]
      OR EXISTS(SELECT 1 FROM sourcing_finance_reconciliations WHERE sourcing_contract_document_id=previous.sourcing_contract_document_id)))
    OR NEW.template_version IS DISTINCT FROM (CASE WHEN event.after_state->>'mode'='manual_content'
      THEN previous.template_version
      ELSE (SELECT max(template_version) FROM sourcing_contract_template_versions WHERE effective_from<=CURRENT_TIMESTAMP) END)
    OR (event.after_state->>'templateVersion')::integer IS DISTINCT FROM NEW.template_version
    OR (NEW.approval_snapshot-fields) IS DISTINCT FROM (previous.approval_snapshot-fields)
  THEN RAISE EXCEPTION 'supplier refresh requires authorized unchanged contract and audit' USING ERRCODE='42501'; END IF;
  RETURN NEW;
END $$;

-- source 0242_warehouse_supervisor_digital_dispatch 1
-- Preserve digital warehouse dispatch provenance; add the supervisor role only.
-- No employee, task, PO, cutting, contract or historical business fact is changed.
CREATE OR REPLACE FUNCTION guard_sourcing_production_creation() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE source_case sourcing_cases%ROWTYPE;
BEGIN
  SELECT * INTO source_case FROM sourcing_cases WHERE sourcing_case_id=NEW.sourcing_case_id FOR UPDATE;
  IF source_case.deleted_at IS NOT NULL OR NOT EXISTS (
    SELECT 1 FROM sourcing_approval_snapshots snapshot
    JOIN sourcing_contract_documents document USING(sourcing_approval_snapshot_id)
    JOIN operation_events event ON event.event_id=NEW.operation_event_id
    WHERE snapshot.sourcing_approval_snapshot_id=NEW.sourcing_approval_snapshot_id
      AND snapshot.sourcing_case_id=NEW.sourcing_case_id
      AND snapshot.sourcing_decision_id=NEW.sourcing_decision_id
      AND snapshot.decision_version=NEW.decision_version
      AND snapshot.sourcing_decision_id=(SELECT sourcing_decision_id FROM sourcing_decisions
        WHERE sourcing_case_id=NEW.sourcing_case_id ORDER BY decision_version DESC LIMIT 1)
      AND document.sourcing_contract_document_id=NEW.sourcing_contract_document_id
      AND document.status='ready' AND document.pdf_attachment_id IS NOT NULL
      AND document.contract_number=NEW.contract_number AND document.contract_version=NEW.contract_version
      AND snapshot.supplier_id=NEW.supplier_id AND snapshot.supplier_name_snapshot=NEW.supplier_name_snapshot
      AND snapshot.quantity=NEW.quantity AND snapshot.processes=NEW.processes
      AND snapshot.delivery_date IS NOT DISTINCT FROM NEW.delivery_date
      AND snapshot.gender IS NOT DISTINCT FROM NEW.gender
      AND snapshot.style_name_snapshot IS NOT DISTINCT FROM NEW.style_name_snapshot
      AND NEW.first_style_no=(SELECT style_no FROM sourcing_approval_snapshot_lines
        WHERE sourcing_approval_snapshot_id=NEW.sourcing_approval_snapshot_id ORDER BY position LIMIT 1)
      AND event.action='sourcing.production.dispatch' AND event.entity_type='sourcing_production_order'
      AND event.entity_id=NEW.production_order_id::text AND event.actor_id=NEW.dispatched_by
      AND event.authorization_capability='sourcing:contract:record'
      AND (CASE WHEN source_case.workflow_generation='digital_production_v1' THEN
        (event.actor_roles && ARRAY['root_superuser','warehouse_receiver','warehouse_supervisor']::text[] AND EXISTS(
          SELECT 1 FROM digital_production_child_links l JOIN digital_factory_routes r USING(production_order_id)
          JOIN digital_factory_facts f USING(preparation_id)
          WHERE l.module='sourcing' AND l.child_id=NEW.sourcing_case_id AND f.kind='仓库实际发厂'
            AND f.actor_id=event.actor_id AND f.occurred_at=NEW.dispatched_at
            AND f.payload->>'supplierId'=NEW.supplier_id::text
        )) ELSE (event.actor_roles @> ARRAY['root_superuser']::text[] OR
        (event.actor_roles @> ARRAY['order_merchandiser']::text[] AND event.actor_id=source_case.created_by)) END)
      AND event.after_state->>'contractDocumentId'=NEW.sourcing_contract_document_id::text
  ) THEN RAISE EXCEPTION 'dispatch requires current approved ready contract and authorized audit' USING ERRCODE='55000'; END IF;
  RETURN NEW;
END;
$$;

-- source 0243_misc_order_stable_association 1
-- Additive only: historical text, orders, execution and wages are untouched.
ALTER TABLE pattern_room_orders ADD COLUMN misc_association jsonb;

-- source 0243_misc_order_stable_association 2
ALTER TABLE pattern_room_orders ADD CONSTRAINT misc_order_stable_association_shape CHECK (
 misc_association IS NULL OR (kind='misc' AND jsonb_typeof(misc_association)='object'
 AND misc_association ?& ARRAY['kind','id','styleNo','label']
 AND jsonb_typeof(misc_association->'kind')='string' AND misc_association->>'kind' IN ('source','po') AND jsonb_typeof(misc_association->'id')='string'
 AND jsonb_typeof(misc_association->'styleNo')='string' AND jsonb_typeof(misc_association->'label')='string')
);

-- source 0244_development_sewing_result_attachments 1
-- Existing history stays immutable. Only new sewing-result uploads carry a task identity.
ALTER TABLE digital_development_upload_purposes
 DROP CONSTRAINT digital_development_upload_purposes_purpose_check,
 ADD COLUMN task_id uuid REFERENCES digital_production_tasks(task_id),
 ADD CONSTRAINT digital_development_upload_purposes_purpose_check CHECK(purpose IN ('工艺开发板','面料报告','车板成果')),
 ADD CONSTRAINT digital_development_upload_task_check CHECK((purpose='车板成果')=(task_id IS NOT NULL));

-- source 0245_development_pattern_result_attachments 1
-- Preserve legacy purposes; new paper results are scoped to an exact task.
ALTER TABLE digital_development_upload_purposes
 DROP CONSTRAINT digital_development_upload_purposes_purpose_check,
 DROP CONSTRAINT digital_development_upload_task_check,
 ADD CONSTRAINT digital_development_upload_purposes_purpose_check CHECK(purpose IN ('工艺开发板','面料报告','车板成果','纸样成果')),
 ADD CONSTRAINT digital_development_upload_task_check CHECK((purpose IN ('车板成果','纸样成果'))=(task_id IS NOT NULL));

-- source 0246_development_round_arrangements 1
-- Current-round plans are separate from immutable task/work/payroll history.
-- No historical plan, assignee, timestamp or wage is backfilled.
CREATE TABLE digital_development_round_arrangements (
 source_id uuid NOT NULL REFERENCES digital_production_sources(source_id),
 round_number integer NOT NULL CHECK(round_number>0),
 document_version integer NOT NULL CHECK(document_version>0),
 version integer NOT NULL CHECK(version>0),
 entries jsonb NOT NULL CHECK(jsonb_typeof(entries)='object'),
 manager_id uuid REFERENCES app_users(id),
 changed_by uuid NOT NULL REFERENCES app_users(id),
 changed_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(source_id,round_number)
);

-- source 0246_development_round_arrangements 2
CREATE TRIGGER digital_development_round_arrangements_no_delete
 BEFORE DELETE ON digital_development_round_arrangements
 FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0247_development_material_verification 1
-- Clerk facts are separate from designer documents; historical checks are untouched.
CREATE TABLE digital_development_material_verifications (
 source_id uuid NOT NULL REFERENCES digital_production_sources(source_id),
 round_number integer NOT NULL CHECK(round_number>0),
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

-- source 0247_development_material_verification 2
CREATE TRIGGER digital_development_material_verifications_no_delete
 BEFORE DELETE ON digital_development_material_verifications
 FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0248_development_document_amendments 1
-- Same production round, append-only corrections. Frozen 0222/0225 snapshots remain intact.
CREATE TABLE digital_development_amendment_drafts (
 task_id uuid PRIMARY KEY REFERENCES digital_production_tasks(task_id),
 source_id uuid NOT NULL REFERENCES digital_development_documents(source_id),
 round_number integer NOT NULL CHECK(round_number>0),
 version integer NOT NULL CHECK(version>0),
 base_document_version integer NOT NULL CHECK(base_document_version>0),
 document jsonb NOT NULL CHECK(jsonb_typeof(document)='object'),
 reason text NOT NULL,
 updated_by uuid NOT NULL REFERENCES app_users(id),
 updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- source 0248_development_document_amendments 2
CREATE TABLE digital_development_amendments (
 amendment_id uuid PRIMARY KEY,
 source_id uuid NOT NULL REFERENCES digital_development_documents(source_id),
 round_number integer NOT NULL CHECK(round_number>0),
 document_version integer NOT NULL CHECK(document_version>0),
 base_document_version integer NOT NULL CHECK(base_document_version>0),
 task_id uuid NOT NULL UNIQUE REFERENCES digital_production_tasks(task_id),
 draft_version integer NOT NULL CHECK(draft_version>0),
 document jsonb NOT NULL CHECK(jsonb_typeof(document)='object'),
 reason text NOT NULL CHECK(length(btrim(reason))>0),
 changes jsonb NOT NULL CHECK(jsonb_typeof(changes)='array'),
 published_by uuid NOT NULL REFERENCES app_users(id),
 published_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(source_id,document_version),
 CHECK(document_version>base_document_version)
);

-- source 0248_development_document_amendments 3
CREATE INDEX digital_development_amendment_round ON digital_development_amendments(source_id,round_number,document_version DESC);

-- source 0248_development_document_amendments 4
CREATE TRIGGER digital_development_amendment_immutable BEFORE UPDATE OR DELETE ON digital_development_amendments
 FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0248_development_document_amendments 5
CREATE VIEW digital_development_effective_documents AS
SELECT d.source_id,COALESCE(a.document_version,d.version) AS version,d.status,COALESCE(a.document,d.document) AS document,
 d.published_at,d.task_id,COALESCE(a.published_by,d.updated_by) AS updated_by,COALESCE(a.published_at,d.updated_at) AS updated_at
FROM digital_development_documents d LEFT JOIN LATERAL(
 SELECT * FROM digital_development_amendments WHERE source_id=d.source_id AND round_number=1 ORDER BY document_version DESC LIMIT 1
)a ON true;

-- source 0248_development_document_amendments 6
CREATE VIEW digital_development_effective_rounds AS
SELECT r.source_id,r.round_number,r.based_on_round,COALESCE(a.document_version,r.document_version) AS document_version,
 COALESCE(a.document,r.document) AS document,r.origin,r.customer_comment,r.internal_problem,r.explanation,r.categories,
 r.affected_nodes,r.output_kind,r.route_nodes,r.inherited,r.return_task_id,r.route_id,r.created_by,r.published_at
FROM digital_development_rounds r LEFT JOIN LATERAL(
 SELECT * FROM digital_development_amendments WHERE source_id=r.source_id AND round_number=r.round_number ORDER BY document_version DESC LIMIT 1
)a ON true;

-- source 0248_development_document_amendments 7
CREATE VIEW digital_development_amended_current_documents AS
SELECT d.source_id,COALESCE(r.document_version,d.version) AS version,d.status,
 COALESCE(r.document,d.document) AS document,COALESCE(r.published_at,d.published_at) AS published_at,
 d.task_id,d.updated_by,d.updated_at,COALESCE(r.round_number,1) AS round_number
FROM digital_development_effective_documents d LEFT JOIN LATERAL(
 SELECT * FROM digital_development_effective_rounds WHERE source_id=d.source_id ORDER BY round_number DESC LIMIT 1
)r ON true;

-- source 0248_development_document_amendments 8
ALTER TABLE digital_development_material_verifications ADD COLUMN draft_return_issues jsonb NOT NULL DEFAULT '[]'::jsonb CHECK(jsonb_typeof(draft_return_issues)='array');

-- source 0249_shared_auxiliary_catalog 7
CREATE TABLE auxiliary_catalog_items (
 auxiliary_id uuid PRIMARY KEY,
 version integer NOT NULL CHECK(version>0),
 name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 100),
 specification text NOT NULL CHECK(length(specification)<=100),
 supplier text NOT NULL CHECK(length(supplier)<=100),
 auxiliary_kind text NOT NULL CHECK(auxiliary_kind IN ('普通辅料','拉链','扁机')),
 active boolean NOT NULL,
 merged_into uuid REFERENCES auxiliary_catalog_items(auxiliary_id),
 changed_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CHECK(merged_into IS NULL OR (merged_into<>auxiliary_id AND NOT active))
);

-- source 0249_shared_auxiliary_catalog 8
CREATE UNIQUE INDEX auxiliary_catalog_current_combination ON auxiliary_catalog_items(lower(btrim(name)),lower(btrim(specification)),lower(btrim(supplier))) WHERE active AND merged_into IS NULL;

-- source 0249_shared_auxiliary_catalog 9
CREATE TABLE auxiliary_catalog_versions (
 auxiliary_id uuid NOT NULL REFERENCES auxiliary_catalog_items(auxiliary_id),
 version integer NOT NULL CHECK(version>0),
 name text NOT NULL,specification text NOT NULL,supplier text NOT NULL,
 auxiliary_kind text NOT NULL CHECK(auxiliary_kind IN ('普通辅料','拉链','扁机')),
 active boolean NOT NULL,merged_into uuid REFERENCES auxiliary_catalog_items(auxiliary_id),
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 500),
 changed_by uuid NOT NULL REFERENCES app_users(id),
 operation_event_id uuid NOT NULL UNIQUE REFERENCES operation_events(event_id),
 changed_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(auxiliary_id,version)
);

-- source 0249_shared_auxiliary_catalog 10
CREATE TABLE auxiliary_catalog_merges (
 source_id uuid PRIMARY KEY REFERENCES auxiliary_catalog_items(auxiliary_id),
 target_id uuid NOT NULL REFERENCES auxiliary_catalog_items(auxiliary_id),
 source_version integer NOT NULL,target_version integer NOT NULL,
 operation_event_id uuid NOT NULL UNIQUE REFERENCES operation_events(event_id),
 CHECK(source_id<>target_id),
 FOREIGN KEY(source_id,source_version) REFERENCES auxiliary_catalog_versions(auxiliary_id,version),
 FOREIGN KEY(target_id,target_version) REFERENCES auxiliary_catalog_versions(auxiliary_id,version)
);

-- source 0249_shared_auxiliary_catalog 11
CREATE TRIGGER auxiliary_catalog_version_immutable BEFORE UPDATE OR DELETE ON auxiliary_catalog_versions
 FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0249_shared_auxiliary_catalog 12
CREATE TRIGGER auxiliary_catalog_merge_immutable BEFORE UPDATE OR DELETE ON auxiliary_catalog_merges
 FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0250_todo_content_reads 1
-- A derived arrangement/report ID need not exist in tasks or legacy todos.
CREATE TABLE todo_content_reads (
 recipient_id uuid NOT NULL REFERENCES app_users(id),
 todo_id uuid NOT NULL,
 content_token text NOT NULL CHECK(content_token ~ '^[a-f0-9]{64}$'),
 read_route jsonb NOT NULL CHECK(jsonb_typeof(read_route)='object'),
 read_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(recipient_id,todo_id,content_token)
);

-- source 0250_todo_content_reads 2
CREATE TRIGGER todo_content_read_immutable BEFORE UPDATE OR DELETE ON todo_content_reads
 FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0251_contract_price_acceptance_bridge 1
-- Merge immutable main contract/price migrations with digital production guards.
-- No historical order, return, clock, execution, task or notification is rewritten.
DO $$ BEGIN
  IF to_regclass('sourcing_contract_return_cycles') IS NULL
    OR to_regclass('sourcing_price_reapplications') IS NULL
    OR to_regprocedure('sourcing_validate_price_effect(sourcing_decisions)') IS NULL THEN
    RAISE EXCEPTION 'contract price bridge requires both original main migrations';
  END IF;
END $$;

-- source 0251_contract_price_acceptance_bridge 2
CREATE FUNCTION sourcing_factory_execution_basis(case_id_in uuid,decision_id_in uuid)
RETURNS uuid LANGUAGE sql STABLE AS $$
  WITH RECURSIVE execution AS (
    SELECT sourcing_decision_id FROM sourcing_production_orders WHERE sourcing_case_id=case_id_in
    UNION
    SELECT transfer.factory_decision_id FROM sourcing_production_factory_transfers transfer
      JOIN sourcing_production_orders production USING(production_order_id) WHERE production.sourcing_case_id=case_id_in
  ), basis AS (
    SELECT sourcing_decision_id,sourcing_case_id,supplier_id,decision_version,source_type,supersedes_decision_id
    FROM sourcing_decisions WHERE sourcing_case_id=case_id_in AND sourcing_decision_id=decision_id_in
    UNION ALL
    SELECT parent.sourcing_decision_id,parent.sourcing_case_id,parent.supplier_id,parent.decision_version,parent.source_type,parent.supersedes_decision_id
    FROM basis child JOIN sourcing_decisions parent ON parent.sourcing_decision_id=child.supersedes_decision_id
    WHERE child.source_type='price_reapplication'
      AND NOT EXISTS(SELECT 1 FROM execution WHERE execution.sourcing_decision_id=child.sourcing_decision_id)
      AND parent.sourcing_case_id=child.sourcing_case_id
      AND parent.supplier_id=child.supplier_id AND parent.decision_version<child.decision_version
  )
  SELECT sourcing_decision_id FROM basis WHERE source_type IN ('initial','management_revision','factory_change')
    OR EXISTS(SELECT 1 FROM execution WHERE execution.sourcing_decision_id=basis.sourcing_decision_id);
$$;

-- source 0251_contract_price_acceptance_bridge 3
CREATE OR REPLACE FUNCTION sourcing_factory_remaining_lines(case_id uuid,decision_id uuid)
RETURNS TABLE("position" integer,planned_quantity integer,completed_quantity integer,quantity integer) LANGUAGE sql STABLE AS $$
 SELECT line.position,line.quantity,line.completed_quantity,GREATEST(line.quantity-line.completed_quantity,0)::integer
 FROM sourcing_production_orders production
 CROSS JOIN LATERAL sourcing_factory_execution_lines(production.production_order_id,sourcing_factory_execution_basis(case_id,decision_id)) line
 WHERE production.sourcing_case_id=case_id
 UNION ALL
 SELECT line.position,line.quantity,0,line.quantity FROM current_sourcing_case_lines line
 WHERE line.sourcing_case_id=case_id AND NOT EXISTS(SELECT 1 FROM sourcing_production_orders WHERE sourcing_case_id=case_id);
$$;

-- source 0251_contract_price_acceptance_bridge 4
CREATE OR REPLACE FUNCTION guard_sourcing_factory_execution() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE production sourcing_production_orders%ROWTYPE; decision sourcing_decisions%ROWTYPE; audit operation_events%ROWTYPE;
BEGIN
 SELECT * INTO production FROM sourcing_production_orders WHERE production_order_id=NEW.production_order_id FOR UPDATE;
 SELECT * INTO decision FROM sourcing_decisions WHERE sourcing_decision_id=NEW.factory_decision_id;
 SELECT * INTO audit FROM operation_events WHERE event_id=NEW.operation_event_id;
 IF decision.sourcing_case_id IS DISTINCT FROM production.sourcing_case_id OR decision.source_type IS DISTINCT FROM 'factory_change'
 OR sourcing_factory_execution_basis(production.sourcing_case_id,decision.supersedes_decision_id) IS DISTINCT FROM NEW.from_decision_id OR decision.operation_event_id IS DISTINCT FROM NEW.operation_event_id
 OR audit.action IS DISTINCT FROM 'sourcing.factory_change.effective' OR audit.entity_type IS DISTINCT FROM 'sourcing_case'
 OR audit.entity_id IS DISTINCT FROM production.sourcing_case_id::text
 OR NEW.effective_at IS DISTINCT FROM statement_timestamp()
 OR NEW.from_decision_id IS DISTINCT FROM COALESCE((SELECT factory_decision_id FROM sourcing_production_factory_transfers
   WHERE production_order_id=NEW.production_order_id ORDER BY effective_at DESC LIMIT 1),production.sourcing_decision_id)
 OR NOT EXISTS(SELECT 1 FROM sourcing_approval_snapshots WHERE sourcing_decision_id=NEW.factory_decision_id)
 THEN RAISE EXCEPTION 'factory execution requires its actual approved transfer and active production source' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;

-- source 0251_contract_price_acceptance_bridge 5
CREATE OR REPLACE FUNCTION guard_sourcing_decision_insert()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  source_case sourcing_cases%ROWTYPE;
  current_quote sourcing_ie_quotes%ROWTYPE;
  previous_decision sourcing_decisions%ROWTYPE;
  previous_owner_decision sourcing_owner_decisions%ROWTYPE;
  source_change sourcing_factory_change_requests%ROWTYPE;
  source_verification sourcing_factory_change_decisions%ROWTYPE;
BEGIN
  IF NEW.source_type='price_reapplication' THEN
    PERFORM sourcing_validate_price_effect(NEW);
    RETURN NEW;
  END IF;
  PERFORM 1 FROM sourcing_cases WHERE sourcing_case_id=NEW.sourcing_case_id FOR UPDATE;
  SELECT * INTO source_case FROM sourcing_case_facts_at(NEW.sourcing_case_id);
  IF source_case.sourcing_case_id IS NULL OR NEW.quantity IS DISTINCT FROM (CASE WHEN NEW.source_type='factory_change' THEN (SELECT sum(quantity) FROM sourcing_factory_remaining_lines(NEW.sourcing_case_id,NEW.supersedes_decision_id)) ELSE source_case.order_quantity END) THEN
    RAISE EXCEPTION 'sourcing decision quantity must match the immutable order quantity'
      USING ERRCODE='23514';
  END IF;
  PERFORM sourcing_require_active_factory(
    NEW.supplier_id,NEW.supplier_code_snapshot,NEW.supplier_name_snapshot
  );
  SELECT * INTO previous_decision
  FROM sourcing_decisions
  WHERE sourcing_case_id=NEW.sourcing_case_id
  ORDER BY decision_version DESC
  LIMIT 1;

  IF NEW.source_type IN ('initial','management_revision') THEN
    SELECT * INTO current_quote
    FROM sourcing_ie_quotes
    WHERE sourcing_case_id=NEW.sourcing_case_id
    ORDER BY quote_version DESC
    LIMIT 1;
    IF sourcing_current_status(NEW.sourcing_case_id)<>'pending_management_decision'
      OR current_quote.sourcing_ie_quote_id IS NULL
      OR NEW.source_ie_quote_id<>current_quote.sourcing_ie_quote_id THEN
      RAISE EXCEPTION 'management decision must reference the current IE quote'
        USING ERRCODE='23514';
    END IF;
    IF NEW.source_type='initial' THEN
      IF previous_decision.sourcing_decision_id IS NOT NULL
        OR NEW.decision_version<>1
        OR NEW.supersedes_decision_id IS NOT NULL THEN
        RAISE EXCEPTION 'first management decision must be version 1'
          USING ERRCODE='23514';
      END IF;
    ELSE
      SELECT * INTO previous_owner_decision
      FROM sourcing_owner_decisions
      WHERE sourcing_decision_id=previous_decision.sourcing_decision_id
        AND decision='rejected';
      IF previous_decision.sourcing_decision_id IS NULL
        OR (previous_owner_decision.sourcing_owner_decision_id IS NULL AND NOT EXISTS(
          SELECT 1 FROM sourcing_case_corrections correction JOIN sourcing_case_transitions transition
            ON transition.operation_event_id=correction.operation_event_id
          WHERE correction.sourcing_case_id=NEW.sourcing_case_id
            AND correction.corrected_at>=previous_decision.decided_at
            AND correction.corrected_at<=current_quote.quoted_at))
        OR NEW.decision_version<>previous_decision.decision_version+1
        OR NEW.supersedes_decision_id<>previous_decision.sourcing_decision_id THEN
        RAISE EXCEPTION 'management revision must supersede the owner-rejected decision'
          USING ERRCODE='23514';
      END IF;
    END IF;
    PERFORM sourcing_require_operation_event(
      NEW.operation_event_id,NEW.request_id,NEW.decided_by,
      'sourcing.management_decision.record','sourcing:decision:record',
      NEW.sourcing_case_id,NEW.decision_reason
    );
  ELSE
    IF previous_decision.sourcing_decision_id IS NULL
      OR NEW.decision_version<>previous_decision.decision_version+1
      OR NEW.supersedes_decision_id<>previous_decision.sourcing_decision_id THEN
      RAISE EXCEPTION 'factory change decision must supersede the current decision'
        USING ERRCODE='23514';
    END IF;
    SELECT * INTO source_change
    FROM sourcing_factory_change_requests
    WHERE factory_change_request_id=NEW.source_change_request_id
      AND sourcing_case_id=NEW.sourcing_case_id
      AND from_decision_id=previous_decision.sourcing_decision_id;
    SELECT * INTO source_verification
    FROM sourcing_factory_change_decisions
    WHERE factory_change_request_id=NEW.source_change_request_id
      AND decision='approved'
      AND operation_event_id=NEW.operation_event_id;
    IF source_change.factory_change_request_id IS NULL
      OR source_verification.factory_change_decision_id IS NULL
      OR (
        (source_change.requires_owner_approval OR source_change.initiator_role='owner_group')
        AND source_verification.decision_role<>'owner_group'
      )
      OR (
        NOT source_change.requires_owner_approval
        AND source_change.initiator_role<>'owner_group'
        AND source_verification.decision_role<>'production_management'
      )
      OR (NEW.supplier_id,NEW.supplier_code_snapshot,NEW.supplier_name_snapshot,
          NEW.unit_price,NEW.quantity,NEW.total_amount)
        IS DISTINCT FROM
         (source_change.proposed_supplier_id,source_change.proposed_supplier_code_snapshot,
          source_change.proposed_supplier_name_snapshot,source_change.proposed_unit_price,
          (SELECT sum(quantity) FROM sourcing_factory_remaining_lines(NEW.sourcing_case_id,NEW.supersedes_decision_id)),
          (SELECT sum(round(NEW.unit_price*quantity,2)) FROM sourcing_factory_remaining_lines(NEW.sourcing_case_id,NEW.supersedes_decision_id))) THEN
      RAISE EXCEPTION 'effective factory change must match its approved immutable request'
        USING ERRCODE='55000';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM operation_events event_row
      WHERE event_row.event_id=NEW.operation_event_id
        AND event_row.request_id=NEW.request_id
        AND event_row.actor_id=NEW.decided_by
        AND event_row.action='sourcing.factory_change.effective'
        AND event_row.authorization_capability IN (
          'sourcing:decision:record','sourcing:factory_change:verify','sourcing:owner:approve'
        )
        AND event_row.entity_type='sourcing_case'
        AND event_row.entity_id=NEW.sourcing_case_id::text
        AND event_row.reason IS NOT DISTINCT FROM NEW.decision_reason
    ) THEN
      RAISE EXCEPTION 'factory change effect requires its authorized operation event'
        USING ERRCODE='55000';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

-- source 0251_contract_price_acceptance_bridge 7
-- Same audited mother handover, now including current-version contract tasks.
CREATE OR REPLACE FUNCTION digital_merchandiser_todo_transfer(old_row rework_todos,new_row rework_todos)
RETURNS boolean LANGUAGE plpgsql STABLE AS $$
DECLARE event operation_events%ROWTYPE; assignment audit_events%ROWTYPE; mother digital_production_orders%ROWTYPE;
BEGIN
  IF old_row.status NOT IN ('pending','blocked_recipient') OR new_row.status<>'pending'
     OR old_row.recipient_user_id=new_row.recipient_user_id OR old_row.todo_type<>'business_action'
     OR old_row.entity_type<>'sourcing_case' OR old_row.required_role<>'order_merchandiser'
     OR old_row.route_descriptor->>'routeName'<>'sourcing_detail'
     OR old_row.route_descriptor->>'entityId' IS DISTINCT FROM old_row.entity_id
     OR NOT ((old_row.category IN ('sourcing_contract_return','sourcing_transfer_contract_return','sourcing_price_contract_return') AND old_row.required_capability='sourcing:contract:record')
         OR (old_row.category='sourcing_merchandiser_correction' AND old_row.required_capability='sourcing:inquiry:create'))
     OR NOT (old_row.dedupe_key ~ ('^sourcing:'||old_row.entity_id||':(return|correction):[0-9]+$')
       OR old_row.dedupe_key ~ ('^sourcing:'||old_row.entity_id||':(transfer-return|price-return):[0-9a-f-]{36}:[0-9a-f-]{36}$'))
     OR new_row.delegation_id IS NOT NULL OR new_row.blocked_at IS NOT NULL OR new_row.blocked_reason IS NOT NULL
     OR (to_jsonb(new_row)-ARRAY['recipient_user_id','delegation_id','status','blocked_at','blocked_reason','version','updated_at'])
        IS DISTINCT FROM (to_jsonb(old_row)-ARRAY['recipient_user_id','delegation_id','status','blocked_at','blocked_reason','version','updated_at'])
  THEN RETURN false; END IF;
  SELECT * INTO event FROM operation_events WHERE event_id=nullif(current_setting('dx_rework.todo_event_id',true),'')::uuid
    AND request_id=nullif(current_setting('dx_rework.todo_request_id',true),'') AND action='todo.transfer'
    AND entity_type='rework_todo' AND entity_id=old_row.todo_id::text;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT * INTO assignment FROM audit_events WHERE id=(event.after_state->>'handoverAuditId')::uuid
    AND action='digital_primary_merchandiser_assigned' AND entity_type='digital_access'
    AND entity_id=event.after_state->>'digitalOrderId' AND actor_id=event.actor_id AND request_id=event.request_id
    AND xmin::text=(txid_current()%4294967296)::text;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT o.* INTO mother FROM digital_production_orders o
    JOIN digital_production_child_links l USING(production_order_id)
    JOIN sourcing_cases s ON s.sourcing_case_id=l.child_id
    WHERE o.production_order_id::text=assignment.entity_id AND l.module='sourcing' AND l.child_id::text=old_row.entity_id
      AND to_jsonb(s)->>'workflow_generation'='digital_production_v1';
  IF NOT FOUND OR mother.primary_merchandiser_id IS DISTINCT FROM new_row.recipient_user_id
     OR assignment.before_state->>'primary_merchandiser_id' IS DISTINCT FROM old_row.recipient_user_id::text
     OR assignment.after_state->>'merchandiserId' IS DISTINCT FROM new_row.recipient_user_id::text
     OR (assignment.after_state->>'version')::integer IS DISTINCT FROM mother.version
     OR (assignment.before_state->>'version')::integer+1 IS DISTINCT FROM mother.version
     OR event.before_state->>'recipientUserId' IS DISTINCT FROM old_row.recipient_user_id::text
     OR event.before_state->>'status' IS DISTINCT FROM old_row.status
     OR event.after_state->>'recipientUserId' IS DISTINCT FROM new_row.recipient_user_id::text
     OR event.after_state->>'status' IS DISTINCT FROM new_row.status
     OR NOT todo_user_has_direct_role(new_row.recipient_user_id,old_row.required_role,old_row.required_capability)
     OR NOT ('root_superuser'=ANY(event.actor_roles)
        OR EXISTS(SELECT 1 FROM user_role_assignments a
          JOIN business_roles r ON r.role_code=a.role_code AND r.enabled
          JOIN app_users u ON u.id=a.user_id AND u.enabled AND NOT u.manual_access_disabled
          JOIN identity_mappings i ON i.user_id=u.id AND i.active AND i.employed
          WHERE a.user_id=event.actor_id AND a.revoked_at IS NULL
            AND a.role_code IN ('owner_group','production_management') AND a.role_code=ANY(event.actor_roles)))
  THEN RETURN false; END IF;
  RETURN true;
END;
$$;

-- source 0252_digital_sla_configuration_snapshots 1
-- Additive foundation only: no existing policy/task/clock is rewritten or enabled.
CREATE TABLE digital_sla_configurations (
 configuration_id uuid PRIMARY KEY,
 version integer NOT NULL UNIQUE CHECK(version > 0),
 rule_version text NOT NULL CHECK(rule_version = '20261023.1'),
 values_json jsonb NOT NULL CHECK(jsonb_typeof(values_json) = 'object'),
 created_by uuid NOT NULL REFERENCES app_users(id),
 created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 reason text NOT NULL CHECK(length(btrim(reason)) > 0),
 request_key uuid NOT NULL UNIQUE
);

-- source 0252_digital_sla_configuration_snapshots 2
CREATE TABLE digital_sla_order_snapshots (
 snapshot_id uuid PRIMARY KEY,
 production_order_id uuid NOT NULL REFERENCES production_order_roots(production_order_id),
 revision integer NOT NULL CHECK(revision > 0),
 configuration_id uuid NOT NULL REFERENCES digital_sla_configurations(configuration_id),
 rule_version text NOT NULL CHECK(rule_version = '20261023.1'),
 parameters_json jsonb NOT NULL CHECK(jsonb_typeof(parameters_json) = 'object'),
 created_by uuid NOT NULL REFERENCES app_users(id),
 created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 reason text NOT NULL CHECK(length(btrim(reason)) > 0),
 request_key uuid NOT NULL UNIQUE,
 UNIQUE(production_order_id, revision)
);

-- source 0252_digital_sla_configuration_snapshots 3
CREATE TRIGGER digital_sla_configuration_history
BEFORE UPDATE OR DELETE ON digital_sla_configurations
FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0252_digital_sla_configuration_snapshots 4
CREATE TRIGGER digital_sla_order_snapshot_history
BEFORE UPDATE OR DELETE ON digital_sla_order_snapshots
FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0252_digital_sla_configuration_snapshots 5
COMMENT ON TABLE digital_sla_configurations IS
 'Immutable numeric standards; never activates a route or changes business permissions.';

-- source 0252_digital_sla_configuration_snapshots 6
COMMENT ON TABLE digital_sla_order_snapshots IS
 'Resolved values and source versions per order. New revision cannot erase original plan or historical lateness.';

-- source 0253_digital_sla_plan_history 1
-- Append-only plans and event observations; no legacy backfill and no workflow gate.
CREATE TABLE digital_sla_plans (
 plan_id uuid PRIMARY KEY,
 production_order_id uuid NOT NULL REFERENCES production_order_roots(production_order_id),
 revision integer NOT NULL CHECK(revision > 0),
 snapshot_id uuid NOT NULL REFERENCES digital_sla_order_snapshots(snapshot_id),
 plan_json jsonb NOT NULL CHECK(jsonb_typeof(plan_json) = 'object'),
 created_by uuid NOT NULL REFERENCES app_users(id),
 recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 business_time jsonb NOT NULL CHECK(jsonb_typeof(business_time) = 'object'),
 reason text NOT NULL CHECK(length(btrim(reason)) > 0),
 request_key uuid NOT NULL UNIQUE,
 UNIQUE(production_order_id, revision)
);

-- source 0253_digital_sla_plan_history 2
CREATE TABLE digital_sla_node_facts (
 fact_id uuid PRIMARY KEY,
 production_order_id uuid NOT NULL REFERENCES production_order_roots(production_order_id),
 node_id text NOT NULL CHECK(length(btrim(node_id)) > 0),
 revision integer NOT NULL CHECK(revision > 0),
 plan_id uuid NOT NULL REFERENCES digital_sla_plans(plan_id),
 fact_json jsonb NOT NULL CHECK(jsonb_typeof(fact_json) = 'object'),
 created_by uuid NOT NULL REFERENCES app_users(id),
 recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 business_time jsonb NOT NULL CHECK(jsonb_typeof(business_time) = 'object'),
 reason text NOT NULL CHECK(length(btrim(reason)) > 0),
 request_key uuid NOT NULL UNIQUE,
 UNIQUE(production_order_id, node_id, revision)
);

-- source 0253_digital_sla_plan_history 3
CREATE TRIGGER digital_sla_plan_history BEFORE UPDATE OR DELETE ON digital_sla_plans
FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0253_digital_sla_plan_history 4
CREATE TRIGGER digital_sla_fact_history BEFORE UPDATE OR DELETE ON digital_sla_node_facts
FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0253_digital_sla_plan_history 5
COMMENT ON COLUMN digital_sla_plans.recorded_at IS 'Real audit clock; never scenario time.';

-- source 0253_digital_sla_plan_history 6
COMMENT ON COLUMN digital_sla_node_facts.business_time IS 'Scoped business clock observation, separate from the real audit recording time.';

-- source 0254_digital_sla_policy_references 1
-- Preserve existing immutable publications and the old reader shape. New writers resolve
-- standards from original deadline-policy versions; values_json is a compatibility snapshot.
ALTER TABLE digital_sla_configurations ADD COLUMN policy_refs_json jsonb
 CHECK(policy_refs_json IS NULL OR (jsonb_typeof(policy_refs_json)='object'
   AND policy_refs_json->>'storage'='policy_refs_v1'));

-- source 0254_digital_sla_policy_references 2
COMMENT ON COLUMN digital_sla_configurations.policy_refs_json IS
 'Authoritative policy-version references and parameters not expressible by the original duration policy. Null on historical publications.';

-- source 0254_digital_sla_policy_references 3
COMMENT ON COLUMN digital_sla_configurations.values_json IS
 'Immutable resolved compatibility snapshot. New code reads policy_refs_json when present; no independent edit or synchronization path.';

-- source 0254_digital_sla_policy_references 4
-- An old application may read the compatibility snapshot after rollback, but must not
-- resume the old unpreviewed writer for parameters already adopted by unified publishing.
CREATE FUNCTION guard_digital_sla_policy_publication() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.version>1 AND current_setting('dx.sla_policy_publication',true) IS DISTINCT FROM 'on'
   AND EXISTS(SELECT 1 FROM digital_sla_configurations c,
     LATERAL jsonb_each(c.policy_refs_json->'policies') ref
     WHERE ref.value->>'nodeKey'=NEW.node_key) THEN
   RAISE EXCEPTION 'SLA policy requires unified publication; legacy rollback configuration is read-only'
     USING ERRCODE='55000';
 END IF;
 RETURN NEW;
END;
$$;

-- source 0254_digital_sla_policy_references 5
CREATE TRIGGER digital_sla_policy_publication_guard BEFORE INSERT ON digital_production_deadline_policies
FOR EACH ROW EXECUTE FUNCTION guard_digital_sla_policy_publication();

-- source 0255_development_sla_enrollment 1
-- New-source enrollment is explicit. Existing published routes are not rewritten.
CREATE TABLE digital_development_sla_plans (
 source_id uuid NOT NULL REFERENCES digital_production_sources(source_id),
 revision integer NOT NULL CHECK(revision > 0),
 configuration_id uuid NOT NULL REFERENCES digital_sla_configurations(configuration_id),
 rule_version text NOT NULL CHECK(rule_version='20261023.1'),
 parameters_json jsonb NOT NULL CHECK(jsonb_typeof(parameters_json)='object'),
 plan_json jsonb NOT NULL CHECK(jsonb_typeof(plan_json)='object'),
 route_nodes text[] NOT NULL,
 created_by uuid NOT NULL REFERENCES app_users(id),
 recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 business_time jsonb NOT NULL CHECK(jsonb_typeof(business_time)='object'),
 reason text NOT NULL CHECK(length(btrim(reason))>0),
 event_key text NOT NULL UNIQUE,
 PRIMARY KEY(source_id,revision)
);

-- source 0255_development_sla_enrollment 2
CREATE TRIGGER digital_development_sla_plan_history BEFORE UPDATE OR DELETE ON digital_development_sla_plans
FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0255_development_sla_enrollment 3
-- Optional metadata on new reminders; old information notices and receipt history remain intact.
ALTER TABLE digital_development_notices ADD COLUMN material_id uuid;

-- source 0255_development_sla_enrollment 4
ALTER TABLE digital_production_deadline_revisions ADD COLUMN sla_basis jsonb CHECK(sla_basis IS NULL OR jsonb_typeof(sla_basis)='object');

-- source 0255_development_sla_enrollment 6
ALTER TABLE digital_development_route_facts DROP CONSTRAINT digital_development_route_facts_kind_check,
 ADD CONSTRAINT digital_development_route_facts_kind_check CHECK(kind IN ('发工艺','工艺完成','工艺确认','转交车板','车板完成','洗前检查','洗水送出','洗水完成','尾查通过','尾查退回','最终设计确认','寄出','客户样板确认'));

-- source 0255_development_sla_enrollment 7
ALTER TABLE digital_development_upload_purposes
 DROP CONSTRAINT digital_development_upload_purposes_purpose_check,
 DROP CONSTRAINT digital_development_upload_task_check,
 ADD CONSTRAINT digital_development_upload_purposes_purpose_check CHECK(purpose IN ('工艺开发板','面料报告','车板成果','纸样成果','尾查照片','外部纸样')),
 ADD CONSTRAINT digital_development_upload_task_check CHECK((purpose IN ('车板成果','纸样成果','尾查照片'))=(task_id IS NOT NULL));

-- source 0255_development_sla_enrollment 8
CREATE TABLE digital_development_fixed_cutting (
 version integer PRIMARY KEY CHECK(version>0),
 worker_id uuid NOT NULL REFERENCES app_users(id),
 changed_by uuid NOT NULL REFERENCES app_users(id),
 recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 reason text NOT NULL CHECK(length(btrim(reason))>0)
);

-- source 0255_development_sla_enrollment 9
CREATE TRIGGER digital_development_fixed_cutting_history BEFORE UPDATE OR DELETE ON digital_development_fixed_cutting
FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0255_development_sla_enrollment 10
-- External pattern requests are factual records, not approvals or development gates.
CREATE TABLE digital_development_external_patterns (
 request_id uuid PRIMARY KEY,
 source_id uuid NOT NULL REFERENCES digital_production_sources(source_id),
 round_number integer NOT NULL CHECK(round_number>0),
 requested_at timestamptz NOT NULL,
 requested_by uuid NOT NULL REFERENCES app_users(id),
 note text NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(source_id,round_number)
);

-- source 0255_development_sla_enrollment 11
CREATE TABLE digital_development_external_pattern_receipts (
 request_id uuid PRIMARY KEY REFERENCES digital_development_external_patterns(request_id),
 received_at timestamptz NOT NULL,
 received_by uuid NOT NULL REFERENCES app_users(id),
 attachment_ids uuid[] NOT NULL CHECK(cardinality(attachment_ids)>0),
 note text NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- source 0255_development_sla_enrollment 12
CREATE TRIGGER digital_external_pattern_request_history BEFORE UPDATE OR DELETE ON digital_development_external_patterns
FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0255_development_sla_enrollment 13
CREATE TRIGGER digital_external_pattern_receipt_history BEFORE UPDATE OR DELETE ON digital_development_external_pattern_receipts
FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0255_development_sla_enrollment 15
-- Customer revisions are independent development sources, never extra customer-order quantities.
CREATE TABLE digital_development_revision_sources (
 source_id uuid PRIMARY KEY REFERENCES digital_production_sources(source_id),
 parent_source_id uuid NOT NULL REFERENCES digital_production_sources(source_id),
 root_source_id uuid NOT NULL REFERENCES digital_production_sources(source_id),
 revision_number integer NOT NULL CHECK(revision_number>0),
 parent_round integer NOT NULL CHECK(parent_round>0),
 origin text NOT NULL CHECK(origin IN ('客户新增要求','未达原要求')),
 customer_comment text NOT NULL CHECK(length(btrim(customer_comment))>0),
 explanation text NOT NULL, categories text[] NOT NULL, affected_nodes text[] NOT NULL,
 output_kind text NOT NULL CHECK(output_kind IN ('整件样板','工艺布片')),
 created_by uuid NOT NULL REFERENCES app_users(id), recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CHECK(source_id<>parent_source_id AND source_id<>root_source_id), UNIQUE(root_source_id,revision_number)
);

-- source 0255_development_sla_enrollment 16
CREATE TABLE digital_development_inherited_files (
 source_id uuid NOT NULL REFERENCES digital_development_revision_sources(source_id),
 attachment_id uuid NOT NULL REFERENCES attachments(attachment_id),
 original_source_id uuid NOT NULL REFERENCES digital_production_sources(source_id),
 inherited_by uuid NOT NULL REFERENCES app_users(id), recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(source_id,attachment_id)
);

-- source 0255_development_sla_enrollment 17
CREATE TRIGGER digital_development_revision_source_history BEFORE UPDATE OR DELETE ON digital_development_revision_sources
FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0255_development_sla_enrollment 18
CREATE TRIGGER digital_development_inherited_file_history BEFORE UPDATE OR DELETE ON digital_development_inherited_files
FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0256_bulk_parallel_preparation 1
-- Preserve existing routes and immutable history; only new SLA routes use version 2.
ALTER TABLE digital_bulk_preparations ALTER COLUMN approval_snapshot_id DROP NOT NULL;

-- source 0256_bulk_parallel_preparation 2
ALTER TABLE digital_bulk_preparations ADD COLUMN workflow_version integer NOT NULL DEFAULT 1;

-- source 0256_bulk_parallel_preparation 3
ALTER TABLE digital_bulk_preparations ADD COLUMN sla_snapshot_id uuid REFERENCES digital_sla_order_snapshots(snapshot_id);

-- source 0256_bulk_parallel_preparation 4
ALTER TABLE digital_bulk_preparations ADD CONSTRAINT digital_bulk_workflow_version CHECK (
 (workflow_version=1 AND approval_snapshot_id IS NOT NULL)
 OR (workflow_version=2 AND preshrink='需要预缩' AND sla_snapshot_id IS NOT NULL)
);

-- source 0256_bulk_parallel_preparation 5
COMMENT ON COLUMN digital_bulk_preparations.approval_snapshot_id IS
 'Approval captured when available; technical preparation may precede approval. Cutting checks the current effective business approval.';

-- source 0257_factory_batch_scope 1
-- Preserve historical whole-order routes; new routes explicitly opt into scoped facts.
ALTER TABLE digital_factory_routes ADD COLUMN workflow_version integer NOT NULL DEFAULT 1 CHECK(workflow_version IN (1,2));

-- source 0257_factory_batch_scope 2
ALTER TABLE digital_factory_qc ADD COLUMN allow_dispatch boolean NOT NULL DEFAULT false;

-- source 0257_factory_batch_scope 3
ALTER TABLE digital_factory_qc ADD COLUMN dispatch_reason text NOT NULL DEFAULT '';

-- source 0257_factory_batch_scope 4
ALTER TABLE digital_factory_qc ADD CONSTRAINT factory_failed_release_reason CHECK(NOT allow_dispatch OR result='需处理' AND length(btrim(dispatch_reason))>0);

-- source 0257_factory_batch_scope 5
DROP INDEX digital_factory_one_dispatch;

-- source 0257_factory_batch_scope 6
CREATE UNIQUE INDEX digital_factory_one_legacy_dispatch ON digital_factory_facts(preparation_id) WHERE kind='仓库实际发厂' AND NOT(payload ? 'lines');

-- source 0257_factory_batch_scope 7
CREATE FUNCTION guard_factory_batch_scope() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE route digital_factory_routes%ROWTYPE; item jsonb;
BEGIN
 SELECT * INTO route FROM digital_factory_routes WHERE preparation_id=NEW.preparation_id;
 IF NEW.kind NOT IN ('工艺发出','工艺回仓','仓库实际发厂') THEN RETURN NEW; END IF;
 IF route.workflow_version=1 THEN
  IF NEW.payload ? 'lines' THEN RAISE EXCEPTION 'historical factory route cannot adopt batch scope' USING ERRCODE='55000'; END IF;
 ELSE
  IF jsonb_typeof(NEW.payload->'lines') IS DISTINCT FROM 'array' OR jsonb_array_length(NEW.payload->'lines')=0 THEN RAISE EXCEPTION 'factory batch requires explicit quantities' USING ERRCODE='55000'; END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(NEW.payload->'lines') LOOP
   IF jsonb_typeof(item->'quantity') IS DISTINCT FROM 'number' OR (item->>'quantity')!~'^[1-9][0-9]*$' OR (item->>'quantity')::numeric>10000000
    OR NOT EXISTS(SELECT 1 FROM digital_production_po_lines WHERE production_order_id=route.production_order_id AND line_id::text=item->>'lineId') THEN RAISE EXCEPTION 'invalid factory batch PO or quantity' USING ERRCODE='55000'; END IF;
  END LOOP;
  IF (SELECT count(*)<>count(DISTINCT value->>'lineId') FROM jsonb_array_elements(NEW.payload->'lines')) THEN RAISE EXCEPTION 'duplicate factory batch PO' USING ERRCODE='55000'; END IF;
 END IF;
 RETURN NEW;
END;
$$;

-- source 0257_factory_batch_scope 8
CREATE TRIGGER factory_batch_scope BEFORE INSERT ON digital_factory_facts FOR EACH ROW EXECUTE FUNCTION guard_factory_batch_scope();

-- source 0258_ship_sample_date_target 1
-- Date targets have no fabricated processing start or elapsed-time warning.
-- Existing duration rows retain their original invariants and immutable history.
ALTER TABLE digital_production_deadline_revisions ADD COLUMN deadline_kind text NOT NULL DEFAULT 'duration'
 CHECK(deadline_kind IN ('duration','date_target'));

-- source 0258_ship_sample_date_target 2
ALTER TABLE digital_production_deadline_revisions DROP CONSTRAINT digital_production_deadline_revisions_check;

-- source 0258_ship_sample_date_target 3
ALTER TABLE digital_production_deadline_revisions DROP CONSTRAINT digital_production_deadline_revisions_check1;

-- source 0258_ship_sample_date_target 4
ALTER TABLE digital_production_deadline_revisions ADD CONSTRAINT digital_deadline_typed_boundary CHECK(
 (deadline_kind='duration' AND (warning_at IS NULL)=(due_at IS NULL)
  AND (due_at IS NULL OR (entered_at IS NOT NULL AND warning_at>=entered_at AND due_at>=warning_at)))
 OR (deadline_kind='date_target' AND policy_node_key='bulk_ship_sample' AND entered_at IS NULL AND warning_at IS NULL
  AND coalesce(sla_basis->>'precision'='date' AND sla_basis->>'exclusive'='true'
    AND length(sla_basis->>'snapshotId')>0,false))
);

-- source 0260_digital_closure_owner_authority 1
-- Authorized owner parity for this business exception; audit, live identity and immutable history stay mandatory.
CREATE OR REPLACE FUNCTION guard_digital_special_closure() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT (access_is_root_actor(NEW.closed_by) OR EXISTS(SELECT 1 FROM app_users u JOIN user_role_assignments r ON r.user_id=u.id
  JOIN business_roles role ON role.role_code=r.role_code AND role.enabled
  WHERE u.id=NEW.closed_by AND u.enabled AND NOT coalesce((to_jsonb(u)->>'manual_access_disabled')::boolean,false)
  AND r.revoked_at IS NULL AND r.role_code IN ('production_management','owner_group')
  AND EXISTS(SELECT 1 FROM identity_mappings i WHERE i.user_id=u.id AND i.active AND i.employed)))
 OR NOT EXISTS(SELECT 1 FROM audit_events e WHERE e.id=NEW.audit_event_id AND e.actor_id=NEW.closed_by
  AND e.action='digital.order.special_close' AND e.entity_id=NEW.production_order_id::text)
 THEN RAISE EXCEPTION 'Only the active production director, owner or Root may special-close an order' USING ERRCODE='42501';END IF;
 RETURN NEW;
END;$$;

-- source 0261_factory_change_guard_history_convergence 1
-- Converge clean and previously integrated histories after the immutable main 0230.
-- Keep the integrated remaining-quantity/amount rules and all original authorization/audit guards.
CREATE OR REPLACE FUNCTION guard_sourcing_factory_change_request_insert()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  source_case sourcing_cases%ROWTYPE;
  current_decision sourcing_decisions%ROWTYPE;
  expected_action text;
  expected_capability text;
BEGIN
  SELECT * INTO source_case FROM sourcing_cases
  WHERE sourcing_case_id=NEW.sourcing_case_id FOR UPDATE;
  SELECT * INTO current_decision
  FROM sourcing_decisions
  WHERE sourcing_case_id=NEW.sourcing_case_id
  ORDER BY decision_version DESC LIMIT 1;
  expected_action := CASE
    WHEN NEW.initiator_role='owner_group'
      OR (NEW.initiator_role='production_management' AND NOT NEW.requires_owner_approval)
      THEN 'sourcing.factory_change.effective'
    ELSE 'sourcing.factory_change.request'
  END;
  expected_capability := CASE NEW.initiator_role
    WHEN 'order_merchandiser' THEN 'sourcing:factory_change:request'
    WHEN 'production_management' THEN 'sourcing:decision:record'
    ELSE 'sourcing:owner:approve'
  END;
  IF current_decision.sourcing_decision_id IS NULL
    OR NEW.from_decision_id<>current_decision.sourcing_decision_id
    OR NEW.proposed_supplier_id=current_decision.supplier_id
    OR NEW.proposed_quantity IS DISTINCT FROM (SELECT sum(quantity) FROM sourcing_factory_remaining_lines(NEW.sourcing_case_id,NEW.from_decision_id))
    OR NEW.proposed_total_amount IS DISTINCT FROM (SELECT sum(round(NEW.proposed_unit_price*quantity,2)) FROM sourcing_factory_remaining_lines(NEW.sourcing_case_id,NEW.from_decision_id))
    OR NEW.requires_owner_approval<>(NEW.proposed_unit_price>current_decision.unit_price)
    OR EXISTS (
      SELECT 1
      FROM sourcing_factory_change_requests existing
      WHERE existing.sourcing_case_id=NEW.sourcing_case_id
        AND NOT EXISTS (
          SELECT 1 FROM sourcing_decisions effective
          WHERE effective.source_change_request_id=existing.factory_change_request_id
        )
        AND NOT EXISTS (
          SELECT 1 FROM sourcing_factory_change_decisions rejected
          WHERE rejected.factory_change_request_id=existing.factory_change_request_id
            AND rejected.decision='rejected'
        )
    ) THEN
    RAISE EXCEPTION 'factory change must replace the current effective decision'
      USING ERRCODE='23514';
  END IF;
  PERFORM sourcing_require_active_factory(
    NEW.proposed_supplier_id,
    NEW.proposed_supplier_code_snapshot,
    NEW.proposed_supplier_name_snapshot
  );
  PERFORM sourcing_require_operation_event(
    NEW.operation_event_id,NEW.request_id,NEW.requested_by,
    expected_action,expected_capability,
    NEW.sourcing_case_id,NEW.change_reason
  );
  RETURN NEW;
END;
$$;

-- source 0262_acceptance_sla_clock 1
-- Acceptance-only tool state. Ordinary production business tables and clocks are unchanged.
CREATE TABLE acceptance_sla_clock_scenarios (
 scenario_id uuid PRIMARY KEY,
 name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 80),
 corporation_id text NOT NULL,
 initial_time timestamptz NOT NULL CHECK(isfinite(initial_time)),
 business_now timestamptz NOT NULL CHECK(isfinite(business_now)),
 version integer NOT NULL DEFAULT 1 CHECK(version>0),
 business_revision bigint NOT NULL DEFAULT 0 CHECK(business_revision>=0),
 configuration_id uuid NOT NULL REFERENCES digital_sla_configurations(configuration_id),
 created_by uuid NOT NULL REFERENCES app_users(id),
 request_key uuid NOT NULL UNIQUE,
 copied_from uuid REFERENCES acceptance_sla_clock_scenarios(scenario_id),
 created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- source 0262_acceptance_sla_clock 2
CREATE TABLE acceptance_sla_clock_resources (
 resource_kind text NOT NULL CHECK(resource_kind IN ('source','order')),
 resource_id uuid NOT NULL,
 scenario_id uuid NOT NULL REFERENCES acceptance_sla_clock_scenarios(scenario_id),
 audit_event_id uuid NOT NULL REFERENCES audit_events(id),
 created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(resource_kind,resource_id)
);

-- source 0262_acceptance_sla_clock 3
CREATE INDEX acceptance_sla_clock_resource_scenario ON acceptance_sla_clock_resources(scenario_id);

-- source 0262_acceptance_sla_clock 4
CREATE TABLE acceptance_sla_clock_events (
 event_id uuid PRIMARY KEY,
 scenario_id uuid NOT NULL REFERENCES acceptance_sla_clock_scenarios(scenario_id),
 request_key uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN ('advance','configuration')),
 payload_hash char(64) NOT NULL,
 actor_id uuid NOT NULL REFERENCES app_users(id),
 before_time timestamptz NOT NULL,
 after_time timestamptz NOT NULL CHECK(after_time>=before_time),
 version integer NOT NULL CHECK(version>0),
 response_json jsonb NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(scenario_id,request_key), UNIQUE(scenario_id,version)
);

-- source 0262_acceptance_sla_clock 5
CREATE TABLE acceptance_sla_clock_scans (
 scan_id uuid PRIMARY KEY,
 scenario_id uuid NOT NULL REFERENCES acceptance_sla_clock_scenarios(scenario_id),
 request_key uuid NOT NULL,
 clock_version integer NOT NULL,
 business_time timestamptz NOT NULL,
 actor_id uuid NOT NULL REFERENCES app_users(id),
 status text NOT NULL CHECK(status IN ('pending','completed','failed')),
 result_json jsonb NOT NULL DEFAULT '{}',
 error_message text NOT NULL DEFAULT '',
 started_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 finished_at timestamptz,
 UNIQUE(scenario_id,request_key),
 CHECK((status='pending')=(finished_at IS NULL))
);

-- source 0262_acceptance_sla_clock 6
CREATE TABLE acceptance_sla_clock_receipts (
 receipt_id uuid PRIMARY KEY,
 scenario_id uuid NOT NULL REFERENCES acceptance_sla_clock_scenarios(scenario_id),
 native_kind text NOT NULL CHECK(native_kind IN ('digital','todo')),
 native_event_id uuid NOT NULL,
 recipient_id uuid NOT NULL REFERENCES app_users(id),
 business_time timestamptz NOT NULL,
 details_json jsonb NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(scenario_id,native_kind,native_event_id,recipient_id)
);

-- source 0262_acceptance_sla_clock 7
CREATE FUNCTION acceptance_sla_clock_guard_scenario() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Acceptance scenario history cannot be deleted'; END IF;
 IF NEW.scenario_id<>OLD.scenario_id OR NEW.name<>OLD.name OR NEW.initial_time<>OLD.initial_time OR NEW.corporation_id<>OLD.corporation_id OR NEW.created_by<>OLD.created_by
  OR NEW.created_at<>OLD.created_at OR NEW.request_key<>OLD.request_key OR NEW.copied_from IS DISTINCT FROM OLD.copied_from
  OR NEW.business_now<OLD.business_now OR NEW.version<OLD.version OR NEW.version>OLD.version+1
  OR NEW.business_revision<OLD.business_revision
  OR ((NEW.business_now<>OLD.business_now OR NEW.configuration_id<>OLD.configuration_id) AND NEW.version<>OLD.version+1)
 THEN RAISE EXCEPTION 'Invalid Acceptance clock transition'; END IF;
 RETURN NEW;
END;
$$;

-- source 0262_acceptance_sla_clock 8
CREATE TRIGGER acceptance_sla_clock_scenario_guard BEFORE UPDATE OR DELETE ON acceptance_sla_clock_scenarios
 FOR EACH ROW EXECUTE FUNCTION acceptance_sla_clock_guard_scenario();

-- source 0262_acceptance_sla_clock 9
CREATE FUNCTION acceptance_sla_clock_guard_resource() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE root_created timestamptz; root_actor uuid; root_xid text; source uuid; audit_actor uuid; audit_action text; audit_entity text; audit_xid text; scene acceptance_sla_clock_scenarios%ROWTYPE;
BEGIN
 SELECT * INTO STRICT scene FROM acceptance_sla_clock_scenarios WHERE scenario_id=NEW.scenario_id;
 IF NEW.resource_kind='source' THEN
  SELECT created_at,created_by,xmin::text INTO root_created,root_actor,root_xid FROM digital_production_sources WHERE source_id=NEW.resource_id;
 ELSE
  SELECT created_at,created_by,xmin::text,source_id INTO root_created,root_actor,root_xid,source FROM digital_production_orders WHERE production_order_id=NEW.resource_id;
  IF source IS NOT NULL AND NOT EXISTS(SELECT 1 FROM acceptance_sla_clock_resources WHERE resource_kind='source' AND resource_id=source AND scenario_id=NEW.scenario_id)
   THEN RAISE EXCEPTION 'Acceptance order source must belong to the same scenario'; END IF;
 END IF;
 SELECT actor_id,action,entity_id,xmin::text INTO audit_actor,audit_action,audit_entity,audit_xid FROM audit_events WHERE id=NEW.audit_event_id;
 IF root_created IS NULL OR root_created<scene.created_at OR root_xid<>(txid_current()%4294967296)::text
  OR audit_xid<>(txid_current()%4294967296)::text OR audit_entity<>NEW.resource_id::text
  OR audit_action<>(CASE WHEN NEW.resource_kind='source' THEN 'digital_source_created' ELSE 'digital_order_created' END)
  OR NOT EXISTS(SELECT 1 FROM identity_mappings i JOIN app_users u ON u.id=i.user_id WHERE i.user_id=root_actor AND u.enabled AND coalesce((to_jsonb(u)->>'manual_access_disabled')::boolean,false)=false AND i.provider='dingtalk' AND i.corp_id=scene.corporation_id AND i.provider_user_id LIKE 'uat-%' AND i.union_id LIKE 'uat-union-%' AND i.active AND i.employed)
  OR NOT EXISTS(SELECT 1 FROM identity_mappings i JOIN app_users u ON u.id=i.user_id WHERE i.user_id=audit_actor AND u.enabled AND coalesce((to_jsonb(u)->>'manual_access_disabled')::boolean,false)=false AND i.provider='dingtalk' AND i.corp_id=scene.corporation_id AND i.provider_user_id LIKE 'uat-%' AND i.union_id LIKE 'uat-union-%' AND i.active AND i.employed)
 THEN RAISE EXCEPTION 'Only newly created UAT business resources may join an Acceptance clock'; END IF;
 RETURN NEW;
END;
$$;

-- source 0262_acceptance_sla_clock 10
CREATE TRIGGER acceptance_sla_clock_resource_guard BEFORE INSERT ON acceptance_sla_clock_resources
 FOR EACH ROW EXECUTE FUNCTION acceptance_sla_clock_guard_resource();

-- source 0262_acceptance_sla_clock 11
CREATE TRIGGER acceptance_sla_clock_resource_immutable BEFORE UPDATE OR DELETE ON acceptance_sla_clock_resources
 FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0262_acceptance_sla_clock 12
CREATE TRIGGER acceptance_sla_clock_event_immutable BEFORE UPDATE OR DELETE ON acceptance_sla_clock_events
 FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0262_acceptance_sla_clock 13
CREATE TRIGGER acceptance_sla_clock_receipt_immutable BEFORE UPDATE OR DELETE ON acceptance_sla_clock_receipts
 FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0263_contract_business_ready_facts 1
-- PDF generation/return monitoring retain their real audit columns. No historical backfill.
CREATE TABLE sourcing_contract_business_ready_facts (
 sourcing_contract_document_id uuid PRIMARY KEY REFERENCES sourcing_contract_documents(sourcing_contract_document_id),
 sourcing_case_id uuid NOT NULL REFERENCES sourcing_cases(sourcing_case_id),
 pdf_attachment_id uuid NOT NULL REFERENCES attachments(attachment_id),
 pdf_sha256 char(64) NOT NULL CHECK(pdf_sha256 ~ '^[0-9a-f]{64}$'),
 business_ready_at timestamptz NOT NULL CHECK(isfinite(business_ready_at)),
 business_time jsonb NOT NULL CHECK(jsonb_typeof(business_time)='object'),
 operation_event_id uuid NOT NULL UNIQUE REFERENCES operation_events(event_id),
 is_first_for_case boolean NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- source 0263_contract_business_ready_facts 2
CREATE UNIQUE INDEX sourcing_contract_first_business_ready ON sourcing_contract_business_ready_facts(sourcing_case_id) WHERE is_first_for_case;

-- source 0263_contract_business_ready_facts 3
CREATE FUNCTION guard_sourcing_contract_business_ready() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
 document sourcing_contract_documents%ROWTYPE; file attachments%ROWTYPE; audit operation_events%ROWTYPE;
 document_xid text; audit_xid text; bound_scene uuid; scene acceptance_sla_clock_scenarios%ROWTYPE;
BEGIN
 SELECT * INTO document FROM sourcing_contract_documents WHERE sourcing_contract_document_id=NEW.sourcing_contract_document_id;
 SELECT xmin::text INTO document_xid FROM sourcing_contract_documents WHERE sourcing_contract_document_id=NEW.sourcing_contract_document_id;
 SELECT * INTO file FROM attachments WHERE attachment_id=NEW.pdf_attachment_id;
 SELECT * INTO audit FROM operation_events WHERE event_id=NEW.operation_event_id;
 SELECT xmin::text INTO audit_xid FROM operation_events WHERE event_id=NEW.operation_event_id;
 IF document.sourcing_contract_document_id IS NULL OR document.sourcing_case_id<>NEW.sourcing_case_id
  OR document.status<>'ready' OR document.generated_at IS DISTINCT FROM CURRENT_TIMESTAMP
  OR document_xid<>(txid_current()%4294967296)::text OR audit_xid<>(txid_current()%4294967296)::text
  OR document.pdf_attachment_id IS DISTINCT FROM NEW.pdf_attachment_id OR document.pdf_sha256 IS DISTINCT FROM NEW.pdf_sha256
  OR file.attachment_id IS NULL OR file.status IS DISTINCT FROM 'ready' OR file.entity_type IS DISTINCT FROM 'sourcing_contract_document'
  OR file.mime_type IS DISTINCT FROM 'application/pdf'
  OR file.entity_id IS DISTINCT FROM NEW.sourcing_contract_document_id::text OR file.sha256 IS DISTINCT FROM NEW.pdf_sha256
  OR audit.event_id IS NULL OR audit.action<>'sourcing.contract.business_ready'
  OR audit.entity_type<>'sourcing_contract_document' OR audit.entity_id<>NEW.sourcing_contract_document_id::text
  OR audit.after_state->>'sourcingCaseId' IS DISTINCT FROM NEW.sourcing_case_id::text
  OR audit.after_state->>'pdfAttachmentId' IS DISTINCT FROM NEW.pdf_attachment_id::text
  OR audit.after_state->>'pdfSha256' IS DISTINCT FROM NEW.pdf_sha256
  OR audit.after_state->'firstForCase' IS DISTINCT FROM to_jsonb(NEW.is_first_for_case)
  OR NEW.is_first_for_case IS DISTINCT FROM (NOT EXISTS(SELECT 1 FROM sourcing_contract_documents d
    WHERE d.sourcing_case_id=NEW.sourcing_case_id AND d.sourcing_contract_document_id<>NEW.sourcing_contract_document_id AND d.generated_at IS NOT NULL))
  OR audit.after_state->'businessTime' IS DISTINCT FROM NEW.business_time
  OR (audit.after_state->>'businessReadyAt')::timestamptz IS DISTINCT FROM NEW.business_ready_at
  OR (NEW.business_time->>'now')::timestamptz IS DISTINCT FROM NEW.business_ready_at
  OR jsonb_typeof(NEW.business_time->'revision') IS DISTINCT FROM 'number'
  OR NOT (NEW.business_time->>'revision' ~ '^[0-9]+$')
  OR NOT (NEW.business_time ?& ARRAY['now','scenarioId','revision'])
  OR NEW.business_time-ARRAY['now','scenarioId','revision']<>'{}'::jsonb
 THEN RAISE EXCEPTION 'Contract business ready requires this first successful PDF transaction and matching audit'; END IF;
 SELECT m.scenario_id INTO bound_scene FROM digital_production_child_links l
  JOIN acceptance_sla_clock_resources m ON m.resource_kind='order' AND m.resource_id=l.production_order_id
  WHERE l.module='sourcing' AND l.child_id=NEW.sourcing_case_id;
 IF bound_scene IS NULL THEN
  IF NEW.business_time->>'scenarioId' IS NOT NULL OR (NEW.business_time->>'revision')::bigint<>0
  THEN RAISE EXCEPTION 'Ordinary contract cannot claim an Acceptance clock'; END IF;
 ELSE
  SELECT * INTO STRICT scene FROM acceptance_sla_clock_scenarios WHERE scenario_id=bound_scene;
  IF NEW.business_time->>'scenarioId' IS DISTINCT FROM bound_scene::text
   OR (NEW.business_time->>'revision')::bigint<>scene.version OR NEW.business_ready_at<>scene.business_now
   OR NOT EXISTS(SELECT 1 FROM identity_mappings i JOIN app_users u ON u.id=i.user_id
     WHERE i.user_id=audit.actor_id AND u.enabled AND NOT u.manual_access_disabled
      AND i.provider='dingtalk' AND i.corp_id=scene.corporation_id AND i.provider_user_id LIKE 'uat-%'
      AND i.union_id LIKE 'uat-union-%' AND i.active AND i.employed)
  THEN RAISE EXCEPTION 'Contract business ready clock must match the original scenario and active UAT actor'; END IF;
 END IF;
 RETURN NEW;
END;
$$;

-- source 0263_contract_business_ready_facts 4
CREATE TRIGGER sourcing_contract_business_ready_guard BEFORE INSERT ON sourcing_contract_business_ready_facts
 FOR EACH ROW EXECUTE FUNCTION guard_sourcing_contract_business_ready();

-- source 0263_contract_business_ready_facts 5
CREATE TRIGGER sourcing_contract_business_ready_immutable BEFORE UPDATE OR DELETE ON sourcing_contract_business_ready_facts
 FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0264_production_reporting_business_calendar 1
-- Append-only compatibility: business dates use the original native order clock.
-- Audit timestamps, transfer quantity cutoffs, existing rows and authorizations are unchanged.
CREATE FUNCTION sourcing_production_clock_scope(target uuid)
RETURNS TABLE(native_order_id uuid, scenario_id uuid) LANGUAGE plpgsql AS $$
DECLARE case_id uuid; generation text; production_mother uuid; case_mother uuid;
BEGIN
 SELECT p.sourcing_case_id,c.workflow_generation INTO STRICT case_id,generation
 FROM sourcing_production_orders p JOIN sourcing_cases c USING(sourcing_case_id) WHERE p.production_order_id=target;
 SELECT l.production_order_id INTO production_mother FROM digital_production_child_links l WHERE l.module='production' AND l.child_id=target;
 SELECT l.production_order_id INTO case_mother FROM digital_production_child_links l WHERE l.module='sourcing' AND l.child_id=case_id;
 IF generation='digital_production_v1' THEN
  IF production_mother IS NULL OR case_mother IS DISTINCT FROM production_mother
  THEN RAISE EXCEPTION 'Production calendar requires the original native order and case links' USING ERRCODE='55000'; END IF;
 ELSIF production_mother IS NOT NULL OR case_mother IS NOT NULL THEN
  RAISE EXCEPTION 'Legacy production cannot claim a native order clock' USING ERRCODE='55000';
 END IF;
 RETURN QUERY SELECT production_mother,r.scenario_id FROM (SELECT 1) one_row
 LEFT JOIN acceptance_sla_clock_resources r ON r.resource_kind='order' AND r.resource_id=production_mother;
END;
$$;

-- source 0264_production_reporting_business_calendar 2
CREATE FUNCTION sourcing_production_business_date(target uuid, audit_id uuid) RETURNS date LANGUAGE plpgsql AS $$
DECLARE scope record; scene acceptance_sla_clock_scenarios%ROWTYPE; audit operation_events%ROWTYPE; audit_xid text; transferred_at timestamptz;
BEGIN
 SELECT * INTO STRICT scope FROM sourcing_production_clock_scope(target);
 SELECT * INTO audit FROM operation_events WHERE event_id=audit_id;
 IF scope.scenario_id IS NULL THEN
  IF audit.after_state->'acceptanceClock' IS NOT NULL
  THEN RAISE EXCEPTION 'Ordinary production cannot claim an Acceptance clock' USING ERRCODE='55000'; END IF;
  -- Ordinary transfers keep their original statement-time audit boundary even
  -- when approval crosses midnight after the transaction began. No caller-supplied date.
  IF audit.action='sourcing.factory_change.effective' THEN
   SELECT transfer.effective_at INTO STRICT transferred_at FROM sourcing_production_factory_transfers transfer
    WHERE transfer.production_order_id=target AND transfer.operation_event_id=audit_id;
   RETURN (transferred_at AT TIME ZONE 'Asia/Shanghai')::date;
  END IF;
  RETURN (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Shanghai')::date;
 END IF;
 SELECT * INTO STRICT scene FROM acceptance_sla_clock_scenarios WHERE scenario_id=scope.scenario_id FOR SHARE;
 SELECT xmin::text INTO audit_xid FROM operation_events WHERE event_id=audit_id;
 IF current_database() !~* '(^|[_-])(accept(ance)?|uat|test)([_-]|$)'
  OR audit.event_id IS NULL OR audit_xid IS DISTINCT FROM (txid_current()%4294967296)::text
  OR audit.after_state->'acceptanceClock'->>'scenarioId' IS DISTINCT FROM scene.scenario_id::text
  OR jsonb_typeof(audit.after_state->'acceptanceClock'->'revision') IS DISTINCT FROM 'number'
  OR audit.after_state->'acceptanceClock'->>'revision' IS DISTINCT FROM scene.version::text
  OR (audit.after_state->'acceptanceClock'->>'now')::timestamptz IS DISTINCT FROM scene.business_now
  OR NOT EXISTS(SELECT 1 FROM identity_mappings i JOIN app_users u ON u.id=i.user_id
    WHERE i.user_id=audit.actor_id AND u.enabled AND NOT u.manual_access_disabled
     AND i.provider='dingtalk' AND i.corp_id=scene.corporation_id AND i.provider_user_id LIKE 'uat-%'
     AND i.union_id LIKE 'uat-union-%' AND i.active AND i.employed)
  OR NOT EXISTS(SELECT 1 FROM owner_bootstrap_consumptions b JOIN identity_mappings i ON i.user_id=b.user_id
    JOIN app_users u ON u.id=b.user_id
    WHERE b.singleton AND b.provider_user_id='uat-root' AND b.corp_id=scene.corporation_id
     AND i.provider='dingtalk' AND i.provider_user_id=b.provider_user_id AND i.corp_id=b.corp_id
     AND i.union_id LIKE 'uat-union-%' AND i.active AND i.employed AND u.enabled AND NOT u.manual_access_disabled
     AND EXISTS(SELECT 1 FROM user_role_assignments r WHERE r.user_id=b.user_id AND r.role_code='owner_group' AND r.revoked_at IS NULL))
 THEN RAISE EXCEPTION 'Production calendar requires the current native scenario, clock version and UAT operation' USING ERRCODE='55000'; END IF;
 RETURN (scene.business_now AT TIME ZONE 'Asia/Shanghai')::date;
END;
$$;

-- source 0264_production_reporting_business_calendar 3
CREATE OR REPLACE FUNCTION guard_sourcing_production_report() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE prior sourcing_production_reports%ROWTYPE; current_status text; finished_on date; total bigint; limit_quantity integer;
 audit operation_events%ROWTYPE; is_root boolean;
BEGIN
 -- Use the same case, user, production lock order as factory approvals and API writes.
 PERFORM 1 FROM sourcing_cases WHERE sourcing_case_id=(SELECT sourcing_case_id FROM sourcing_production_orders WHERE production_order_id=NEW.production_order_id) FOR UPDATE;
 PERFORM 1 FROM app_users WHERE id=NEW.actor_id FOR SHARE;
 PERFORM 1 FROM sourcing_production_orders WHERE production_order_id=NEW.production_order_id FOR UPDATE;
 SELECT * INTO audit FROM operation_events WHERE event_id=NEW.operation_event_id;
 is_root := COALESCE(audit.actor_roles @> ARRAY['root_superuser']::text[],false);
 SELECT status,business_date INTO current_status,finished_on FROM sourcing_production_transitions
 WHERE production_order_id=NEW.production_order_id AND factory_decision_id IS NOT DISTINCT FROM NEW.factory_decision_id ORDER BY sequence DESC LIMIT 1;
 IF NEW.business_date>sourcing_production_business_date(NEW.production_order_id,NEW.operation_event_id)
 OR NOT EXISTS(SELECT 1 FROM sourcing_production_transitions dispatch WHERE dispatch.production_order_id=NEW.production_order_id
   AND dispatch.factory_decision_id IS NOT DISTINCT FROM NEW.factory_decision_id AND dispatch.sequence=1 AND dispatch.business_date<=NEW.business_date)
 OR audit.after_state->>'factoryDecisionId' IS DISTINCT FROM NEW.factory_decision_id::text
 OR audit.actor_id IS DISTINCT FROM NEW.actor_id OR audit.entity_id IS DISTINCT FROM NEW.report_id::text
 OR audit.entity_type IS DISTINCT FROM 'sourcing_production_report'
 OR audit.after_state->>'productionOrderId' IS DISTINCT FROM NEW.production_order_id::text
 OR audit.after_state->>'rootReportId' IS DISTINCT FROM NEW.root_report_id::text
 OR (audit.after_state->>'revision')::integer IS DISTINCT FROM NEW.revision
 OR (audit.after_state->>'position')::integer IS DISTINCT FROM NEW.position
 OR (audit.after_state->>'businessDate')::date IS DISTINCT FROM NEW.business_date
 OR (audit.after_state->>'quantity')::integer IS DISTINCT FROM NEW.quantity
 OR NEW.actor_name IS DISTINCT FROM (SELECT display_name FROM app_users WHERE id=NEW.actor_id)
 OR (NEW.revision=1 AND (audit.action IS DISTINCT FROM 'sourcing.production.report' OR current_status<>'in_production'))
 OR (NEW.revision>1 AND (NOT is_root OR audit.action IS DISTINCT FROM 'sourcing.production.correct' OR audit.reason IS DISTINCT FROM NEW.reason))
 OR (NOT is_root AND (audit.authorization_capability IS DISTINCT FROM 'production-reporting'
   OR NOT (audit.actor_roles @> ARRAY['production_reporter']::text[])
   OR NOT sourcing_production_factory_reporter_allowed(NEW.actor_id,NEW.production_order_id,NEW.factory_decision_id)))
 THEN RAISE EXCEPTION 'invalid production report authorization or date/state' USING ERRCODE='55000'; END IF;
 IF NEW.revision>1 THEN
   SELECT * INTO prior FROM effective_sourcing_production_reports WHERE root_report_id=NEW.root_report_id;
   IF prior.report_id IS NULL OR prior.revision+1<>NEW.revision OR prior.production_order_id<>NEW.production_order_id
     OR prior.factory_decision_id IS DISTINCT FROM NEW.factory_decision_id OR prior.position<>NEW.position OR (current_status<>'in_production' AND NEW.business_date>
       (SELECT business_date FROM sourcing_production_transitions WHERE production_order_id=NEW.production_order_id AND factory_decision_id IS NOT DISTINCT FROM NEW.factory_decision_id AND status='production_completed'))
   THEN RAISE EXCEPTION 'correction must reference latest original report within completion date' USING ERRCODE='55000'; END IF;
 END IF;
 SELECT COALESCE(sum(quantity),0) INTO total FROM effective_sourcing_production_reports
 WHERE production_order_id=NEW.production_order_id AND position=NEW.position AND factory_decision_id IS NOT DISTINCT FROM NEW.factory_decision_id;
 SELECT line.quantity INTO limit_quantity FROM sourcing_production_orders production
 CROSS JOIN LATERAL sourcing_factory_execution_lines(production.production_order_id,COALESCE(NEW.factory_decision_id,production.sourcing_decision_id)) line
 WHERE production.production_order_id=NEW.production_order_id AND line.position=NEW.position;
 IF limit_quantity IS NULL THEN RAISE EXCEPTION 'unknown factory execution line' USING ERRCODE='23514'; END IF;
 IF total-COALESCE(prior.quantity,0)+NEW.quantity>limit_quantity THEN
   RAISE EXCEPTION 'reported quantity exceeds approved line quantity' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END; $$;

-- source 0264_production_reporting_business_calendar 4
CREATE OR REPLACE FUNCTION guard_sourcing_production_execution() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE audit operation_events%ROWTYPE;
BEGIN
 IF NEW.sequence=1 THEN RETURN NEW; END IF;
 PERFORM 1 FROM app_users WHERE id=NEW.actor_id FOR SHARE;
 PERFORM 1 FROM sourcing_production_orders WHERE production_order_id=NEW.production_order_id FOR UPDATE;
 SELECT * INTO audit FROM operation_events WHERE event_id=NEW.operation_event_id;
 IF NEW.business_date>sourcing_production_business_date(NEW.production_order_id,NEW.operation_event_id)
 OR (NEW.status='production_completed' AND NEW.business_date<(SELECT max(business_date) FROM effective_sourcing_production_reports
   WHERE production_order_id=NEW.production_order_id AND factory_decision_id IS NOT DISTINCT FROM NEW.factory_decision_id AND quantity>0))
 OR NOT (COALESCE(audit.actor_roles @> ARRAY['root_superuser']::text[],false) OR
  (audit.authorization_capability='production-reporting' AND audit.actor_roles @> ARRAY['production_reporter']::text[]
   AND sourcing_production_factory_reporter_allowed(NEW.actor_id,NEW.production_order_id,NEW.factory_decision_id)))
 THEN RAISE EXCEPTION 'production execution requires reporter scope and valid business date' USING ERRCODE='55000'; END IF;
 RETURN NEW;
END; $$;

-- source 0264_production_reporting_business_calendar 5
CREATE OR REPLACE FUNCTION guard_sourcing_production_transition() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE previous sourcing_production_transitions%ROWTYPE; production sourcing_production_orders%ROWTYPE; expected_action text;
BEGIN
  SELECT * INTO production FROM sourcing_production_orders WHERE production_order_id=NEW.production_order_id FOR UPDATE;
  SELECT * INTO previous FROM sourcing_production_transitions WHERE production_order_id=NEW.production_order_id AND factory_decision_id IS NOT DISTINCT FROM NEW.factory_decision_id ORDER BY sequence DESC LIMIT 1;
  IF previous.production_transition_id IS NULL THEN
    IF NEW.factory_decision_id IS NOT NULL THEN
      IF NEW.sequence<>1 OR NEW.status<>'in_production' OR NOT EXISTS(SELECT 1 FROM sourcing_production_factory_transfers transfer
        JOIN operation_events event ON event.event_id=transfer.operation_event_id
        WHERE transfer.factory_decision_id=NEW.factory_decision_id AND transfer.production_order_id=NEW.production_order_id
          AND transfer.operation_event_id=NEW.operation_event_id AND event.actor_id=NEW.actor_id
          AND sourcing_production_business_date(NEW.production_order_id,NEW.operation_event_id)=NEW.business_date)
      THEN RAISE EXCEPTION 'new factory execution must start with its approved transfer' USING ERRCODE='23514'; END IF;
      RETURN NEW;
    END IF;
    IF NEW.sequence<>1 OR NEW.status<>'in_production' OR NEW.operation_event_id<>production.operation_event_id
      OR NEW.actor_id<>production.dispatched_by THEN
      RAISE EXCEPTION 'production must start with dispatch' USING ERRCODE='55000'; END IF;
    expected_action := 'sourcing.production.dispatch';
  ELSE
    IF NEW.sequence<>previous.sequence+1 OR NEW.business_date<previous.business_date OR NOT (
      (previous.status='in_production' AND NEW.status='production_completed') OR
      (previous.status='production_completed' AND NEW.status='shipped')) THEN
      RAISE EXCEPTION 'illegal production transition' USING ERRCODE='55000'; END IF;
    expected_action := CASE NEW.status WHEN 'production_completed' THEN 'sourcing.production.complete' ELSE 'sourcing.production.ship' END;
  END IF;
  IF NOT EXISTS(SELECT 1 FROM operation_events event WHERE event.event_id=NEW.operation_event_id
    AND event.actor_id=NEW.actor_id AND event.action=expected_action
    AND event.after_state->>'factoryDecisionId' IS NOT DISTINCT FROM NEW.factory_decision_id::text
    AND event.entity_type='sourcing_production_order' AND event.entity_id=NEW.production_order_id::text)
  THEN RAISE EXCEPTION 'production transition requires matching audit' USING ERRCODE='55000'; END IF;
  RETURN NEW;
END;
$$;

-- source 0265_contract_return_business_time 1
-- Parallel business evidence; original PDF/upload audits, 48h checks and cycles are unchanged.
CREATE FUNCTION sourcing_contract_return_clock_scope(target uuid)
RETURNS TABLE(native_order_id uuid, scenario_id uuid) LANGUAGE plpgsql STABLE ROWS 1 AS $$
DECLARE generation text; mother uuid;
BEGIN
 SELECT c.workflow_generation INTO STRICT generation FROM sourcing_cases c WHERE c.sourcing_case_id=target;
 SELECT l.production_order_id INTO mother FROM digital_production_child_links l WHERE l.module='sourcing' AND l.child_id=target;
 IF generation='digital_production_v1' AND mother IS NULL OR generation<>'digital_production_v1' AND mother IS NOT NULL
 THEN RAISE EXCEPTION 'Contract return requires the original native sourcing link' USING ERRCODE='55000'; END IF;
 RETURN QUERY SELECT mother,r.scenario_id FROM (SELECT 1) one_row
 LEFT JOIN acceptance_sla_clock_resources r ON r.resource_kind='order' AND r.resource_id=mother;
END;
$$;

-- source 0265_contract_return_business_time 2
-- A historical revision is usable only when its exact instant is in the immutable scene ledger.
CREATE FUNCTION sourcing_contract_return_clock_evidence(scene_id uuid, evidence jsonb) RETURNS boolean LANGUAGE plpgsql STABLE AS $$
DECLARE revision bigint; at_time timestamptz; scene acceptance_sla_clock_scenarios%ROWTYPE;
BEGIN
 IF evidence IS NULL OR jsonb_typeof(evidence)<>'object'
  OR NOT(evidence ?& ARRAY['now','scenarioId','revision']) OR evidence-ARRAY['now','scenarioId','revision']<>'{}'::jsonb
  OR jsonb_typeof(evidence->'now') IS DISTINCT FROM 'string'
  OR evidence->>'scenarioId' IS DISTINCT FROM scene_id::text
  OR jsonb_typeof(evidence->'revision') IS DISTINCT FROM 'number'
  OR NOT COALESCE(evidence->>'revision' ~ '^[1-9][0-9]*$',false) THEN RETURN false; END IF;
 revision:=(evidence->>'revision')::bigint; at_time:=(evidence->>'now')::timestamptz;
 IF at_time IS NULL OR NOT isfinite(at_time) THEN RETURN false; END IF;
 SELECT * INTO STRICT scene FROM acceptance_sla_clock_scenarios s WHERE s.scenario_id=scene_id;
 RETURN revision<=scene.version AND at_time<=scene.business_now AND
  (revision=1 AND at_time=scene.initial_time OR EXISTS(SELECT 1 FROM acceptance_sla_clock_events e
    WHERE e.scenario_id=scene_id AND e.version=revision AND e.after_time=at_time));
EXCEPTION WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow OR numeric_value_out_of_range THEN
 RETURN false;
END;
$$;

-- source 0265_contract_return_business_time 3
CREATE FUNCTION sourcing_contract_return_assert_environment(scene_id uuid) RETURNS void LANGUAGE plpgsql STABLE AS $$
BEGIN
 IF current_database() !~* '(^|[_-])(accept(ance)?|uat|test)([_-]|$)' OR NOT EXISTS(
  SELECT 1 FROM acceptance_sla_clock_scenarios s JOIN owner_bootstrap_consumptions b ON b.corp_id=s.corporation_id
  JOIN identity_mappings i ON i.user_id=b.user_id AND i.provider='dingtalk' AND i.corp_id=b.corp_id AND i.provider_user_id=b.provider_user_id
  WHERE s.scenario_id=scene_id AND b.singleton AND b.provider_user_id='uat-root'
   AND EXISTS(SELECT 1 FROM user_role_assignments r WHERE r.user_id=b.user_id AND r.role_code='owner_group' AND r.revoked_at IS NULL))
 THEN RAISE EXCEPTION 'Contract return business clock requires the actual Acceptance Root corporation' USING ERRCODE='55000'; END IF;
END;
$$;

-- source 0265_contract_return_business_time 4
CREATE TABLE sourcing_contract_return_business_facts (
 submission_id uuid PRIMARY KEY REFERENCES sourcing_contract_return_submissions(submission_id),
 sourcing_case_id uuid NOT NULL REFERENCES sourcing_cases(sourcing_case_id),
 business_returned_at timestamptz NOT NULL CHECK(isfinite(business_returned_at)),
 business_time jsonb NOT NULL CHECK(jsonb_typeof(business_time)='object'),
 operation_event_id uuid NOT NULL UNIQUE REFERENCES operation_events(event_id),
 recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- source 0265_contract_return_business_time 5
CREATE FUNCTION guard_sourcing_contract_return_business_fact() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE scope record; scene acceptance_sla_clock_scenarios%ROWTYPE; submission sourcing_contract_return_submissions%ROWTYPE;
 audit operation_events%ROWTYPE; submission_xid text; audit_xid text; files uuid[];
BEGIN
 SELECT * INTO STRICT scope FROM sourcing_contract_return_clock_scope(NEW.sourcing_case_id);
 IF scope.scenario_id IS NULL THEN RAISE EXCEPTION 'Ordinary contract returns retain their original audit lifecycle' USING ERRCODE='55000'; END IF;
 PERFORM sourcing_contract_return_assert_environment(scope.scenario_id);
 SELECT * INTO STRICT scene FROM acceptance_sla_clock_scenarios s WHERE s.scenario_id=scope.scenario_id FOR SHARE;
 SELECT * INTO submission FROM sourcing_contract_return_submissions s WHERE s.submission_id=NEW.submission_id;
 SELECT xmin::text INTO submission_xid FROM sourcing_contract_return_submissions s WHERE s.submission_id=NEW.submission_id;
 SELECT * INTO audit FROM operation_events e WHERE e.event_id=NEW.operation_event_id;
 SELECT xmin::text INTO audit_xid FROM operation_events e WHERE e.event_id=NEW.operation_event_id;
 SELECT array_agg(a.attachment_id ORDER BY a.position) INTO files FROM sourcing_contract_return_attachments a
  JOIN attachments f ON f.attachment_id=a.attachment_id WHERE a.submission_id=NEW.submission_id
   AND f.status='ready' AND f.entity_type='sourcing_contract_return' AND f.entity_id=NEW.sourcing_case_id::text
   AND f.uploaded_by=submission.submitted_by;
 IF submission.submission_id IS NULL OR submission.sourcing_case_id IS DISTINCT FROM NEW.sourcing_case_id
  OR submission_xid IS DISTINCT FROM (txid_current()%4294967296)::text OR audit_xid IS DISTINCT FROM (txid_current()%4294967296)::text
  OR audit.action IS DISTINCT FROM 'sourcing.contract_return.upload' OR audit.entity_type IS DISTINCT FROM 'sourcing_case'
  OR audit.entity_id IS DISTINCT FROM NEW.sourcing_case_id::text OR audit.actor_id IS DISTINCT FROM submission.submitted_by
  OR audit.after_state->>'submissionId' IS DISTINCT FROM NEW.submission_id::text
  OR audit.after_state->>'revision' IS DISTINCT FROM submission.revision::text
  OR audit.after_state->>'sourcingContractDocumentId' IS DISTINCT FROM submission.sourcing_contract_document_id::text
  OR cardinality(files) IS NULL OR cardinality(files) NOT BETWEEN 1 AND 2
  OR (SELECT count(*) FROM sourcing_contract_return_attachments a WHERE a.submission_id=NEW.submission_id)<>cardinality(files)
  OR audit.after_state->'attachmentIds' IS DISTINCT FROM to_jsonb(files)
  OR audit.after_state->'businessTime' IS DISTINCT FROM NEW.business_time
  OR NOT sourcing_contract_return_clock_evidence(scope.scenario_id,NEW.business_time)
  OR NEW.business_time->>'revision' IS DISTINCT FROM scene.version::text
  OR NEW.business_returned_at IS DISTINCT FROM scene.business_now
  OR (NEW.business_time->>'now')::timestamptz IS DISTINCT FROM NEW.business_returned_at
  OR NOT EXISTS(SELECT 1 FROM identity_mappings i JOIN app_users u ON u.id=i.user_id
    WHERE i.user_id=audit.actor_id AND u.enabled AND NOT u.manual_access_disabled AND i.provider='dingtalk'
     AND i.corp_id=scene.corporation_id AND i.provider_user_id LIKE 'uat-%' AND i.union_id LIKE 'uat-union-%' AND i.active AND i.employed)
 THEN RAISE EXCEPTION 'Contract return business evidence requires this UAT submission, files, current event and original clock' USING ERRCODE='55000'; END IF;
 RETURN NEW;
END;
$$;

-- source 0265_contract_return_business_time 6
CREATE TRIGGER sourcing_contract_return_business_fact_guard BEFORE INSERT ON sourcing_contract_return_business_facts
 FOR EACH ROW EXECUTE FUNCTION guard_sourcing_contract_return_business_fact();

-- source 0265_contract_return_business_time 7
CREATE TRIGGER sourcing_contract_return_business_fact_immutable BEFORE UPDATE OR DELETE ON sourcing_contract_return_business_facts
 FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0265_contract_return_business_time 8
-- Preserve the original function and its nine-column legacy/history contract.
-- This projection writes no old clock, PDF, return, attachment or cycle rows.
CREATE FUNCTION sourcing_contract_return_business_state(target uuid)
RETURNS TABLE(sourcing_case_id uuid,contract_return_monitor_enabled boolean,contract_return_catchup boolean,
 contract_generated_at timestamptz,contract_return_due_at timestamptz,contract_returned_at timestamptz,
 contract_return_uploaded_by uuid,contract_return_latest_uploaded_by uuid,return_cycle_id uuid,
 clock_order_id uuid,clock_scenario_id uuid,business_as_of timestamptz,time_quality text,time_reason text,has_valid_return boolean)
LANGUAGE plpgsql STABLE ROWS 1 AS $$
DECLARE legacy record; scope record; scene acceptance_sla_clock_scenarios%ROWTYPE;
 ready record; signed record; returned record; evidence jsonb; count_events bigint; matched_event_id uuid; needs_start boolean;
BEGIN
 SELECT * INTO STRICT legacy FROM sourcing_contract_return_facts(target);
 SELECT * INTO STRICT scope FROM sourcing_contract_return_clock_scope(target);
 sourcing_case_id:=legacy.sourcing_case_id;contract_return_monitor_enabled:=legacy.contract_return_monitor_enabled;
 contract_return_catchup:=legacy.contract_return_catchup;contract_generated_at:=legacy.contract_generated_at;
 contract_return_due_at:=legacy.contract_return_due_at;contract_returned_at:=legacy.contract_returned_at;
 contract_return_uploaded_by:=legacy.contract_return_uploaded_by;contract_return_latest_uploaded_by:=legacy.contract_return_latest_uploaded_by;
 return_cycle_id:=legacy.return_cycle_id;clock_order_id:=scope.native_order_id;clock_scenario_id:=scope.scenario_id;
 business_as_of:=CURRENT_TIMESTAMP;time_quality:='legacy_audit';time_reason:=NULL;has_valid_return:=legacy.contract_returned_at IS NOT NULL;
 IF scope.scenario_id IS NULL THEN RETURN NEXT;RETURN; END IF;
 PERFORM sourcing_contract_return_assert_environment(scope.scenario_id);
 SELECT * INTO STRICT scene FROM acceptance_sla_clock_scenarios s WHERE s.scenario_id=scope.scenario_id;
 business_as_of:=scene.business_now;time_quality:='business_projection';
 IF NOT contract_return_monitor_enabled THEN time_quality:='not_applicable';RETURN NEXT;RETURN; END IF;
 IF return_cycle_id IS NOT NULL THEN
  SELECT f.business_ready_at,f.business_time INTO ready FROM sourcing_contract_return_cycles c
   JOIN sourcing_contract_business_ready_facts f ON f.sourcing_contract_document_id=c.first_document_id
   JOIN sourcing_contract_documents d ON d.sourcing_contract_document_id=c.first_document_id
   WHERE c.sourcing_approval_snapshot_id=return_cycle_id AND f.sourcing_case_id=target
    AND c.generated_at=d.generated_at AND d.sourcing_approval_snapshot_id=c.sourcing_approval_snapshot_id;
 ELSE
  SELECT f.business_ready_at,f.business_time INTO ready FROM sourcing_contract_business_ready_facts f
   JOIN sourcing_contract_documents d USING(sourcing_contract_document_id)
   WHERE f.sourcing_case_id=target AND f.is_first_for_case AND d.generated_at=legacy.contract_generated_at;
 END IF;
 needs_start:=legacy.contract_generated_at IS NOT NULL;
 contract_generated_at:=NULL;contract_return_due_at:=NULL;contract_returned_at:=NULL;has_valid_return:=false;
 IF ready.business_time IS NOT NULL THEN
  IF ready.business_time->>'scenarioId' IS DISTINCT FROM scope.scenario_id::text
   THEN RAISE EXCEPTION 'Contract ready evidence belongs to another scene' USING ERRCODE='55000'; END IF;
  IF sourcing_contract_return_clock_evidence(scope.scenario_id,ready.business_time)
   AND (ready.business_time->>'now')::timestamptz=ready.business_ready_at THEN
   contract_generated_at:=ready.business_ready_at;
   contract_return_due_at:=sourcing_contract_return_add_hours(ready.business_ready_at,48);
  ELSE time_quality:='unknown';time_reason:='原合同业务起点缺少可信场景版本证据'; END IF;
 ELSIF needs_start THEN time_quality:='unknown';time_reason:='旧场景合同缺少原业务就绪时间，无法判定回签时效'; END IF;

 SELECT s.* INTO signed FROM sourcing_contract_return_submissions s
 LEFT JOIN sourcing_contract_documents d ON d.sourcing_contract_document_id=s.sourcing_contract_document_id
 WHERE s.sourcing_case_id=target AND (return_cycle_id IS NULL OR d.sourcing_approval_snapshot_id=return_cycle_id)
  AND EXISTS(SELECT 1 FROM sourcing_contract_return_attachments a JOIN attachments f USING(attachment_id)
    WHERE a.submission_id=s.submission_id AND f.status='ready')
 ORDER BY s.revision LIMIT 1;
 IF signed.submission_id IS NOT NULL THEN
  has_valid_return:=true;contract_return_uploaded_by:=signed.submitted_by;
  SELECT f.business_returned_at,f.business_time INTO returned FROM sourcing_contract_return_business_facts f WHERE f.submission_id=signed.submission_id;
  IF returned.business_time IS NOT NULL THEN
   IF returned.business_time->>'scenarioId' IS DISTINCT FROM scope.scenario_id::text
    THEN RAISE EXCEPTION 'Contract return evidence belongs to another scene' USING ERRCODE='55000'; END IF;
   evidence:=returned.business_time;
  ELSE
   -- Older events are usable only for this same submission, files, immutable UAT identity and clock revision.
   SELECT count(*),min(e.event_id::text)::uuid INTO count_events,matched_event_id FROM operation_events e
    WHERE e.action='sourcing.contract_return.upload' AND e.entity_type='sourcing_case' AND e.entity_id=target::text
     AND e.actor_id=signed.submitted_by AND e.after_state->>'submissionId'=signed.submission_id::text
     AND e.after_state->>'revision'=signed.revision::text
     AND e.after_state->>'sourcingContractDocumentId' IS NOT DISTINCT FROM signed.sourcing_contract_document_id::text
     AND e.after_state->'attachmentIds'=to_jsonb(ARRAY(SELECT a.attachment_id FROM sourcing_contract_return_attachments a WHERE a.submission_id=signed.submission_id ORDER BY a.position))
     AND sourcing_contract_return_clock_evidence(scope.scenario_id,COALESCE(e.after_state->'businessTime',e.after_state->'acceptanceClock'))
     AND EXISTS(SELECT 1 FROM identity_mappings i WHERE i.user_id=e.actor_id AND i.provider='dingtalk'
       AND i.corp_id=scene.corporation_id AND i.provider_user_id LIKE 'uat-%' AND i.union_id LIKE 'uat-union-%');
   IF count_events=1 THEN SELECT COALESCE(e.after_state->'businessTime',e.after_state->'acceptanceClock') INTO evidence FROM operation_events e WHERE e.event_id=matched_event_id; END IF;
  END IF;
  IF sourcing_contract_return_clock_evidence(scope.scenario_id,evidence) THEN contract_returned_at:=(evidence->>'now')::timestamptz;
  ELSE time_quality:='unknown';time_reason:=concat_ws('；',time_reason,'原有效回传缺少匹配的业务时间证据'); END IF;
 ELSIF legacy.contract_returned_at IS NOT NULL THEN
  time_quality:='unknown';time_reason:=concat_ws('；',time_reason,'原回传时间缺少同版本有效文件依据');
 END IF;
 RETURN NEXT;
END;
$$;

-- source 0266_new_flow_creation_context 1
-- New creation metadata only. Historical years, promises and actual times are not inferred.
ALTER TABLE digital_production_orders ADD COLUMN sales_year integer
  CHECK (sales_year IS NULL OR sales_year BETWEEN 1000 AND 9999);

-- source 0266_new_flow_creation_context 2
ALTER TABLE digital_production_orders ADD COLUMN sales_series text
  CHECK (sales_series IS NULL OR sales_series ~ '^P(0[1-9]|1[0-2])$');

-- source 0266_new_flow_creation_context 3
ALTER TABLE digital_production_orders ADD COLUMN requires_color_matching boolean;

-- source 0266_new_flow_creation_context 4
-- New root identities have an independent database uniqueness guarantee. Existing
-- source rows remain untouched, including any historical duplicates/aliases.
CREATE TABLE digital_design_code_registry (
  code_key text PRIMARY KEY CHECK (length(code_key) BETWEEN 1 AND 100),
  source_id uuid NOT NULL UNIQUE REFERENCES digital_production_sources(source_id),
  code text NOT NULL CHECK (length(btrim(code)) BETWEEN 1 AND 100),
  created_by uuid NOT NULL REFERENCES app_users(id),
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (code_key=translate(btrim(code),'ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz'))
);

-- source 0267_customer_quotation_budget_basis 1
-- Customer quotation is distinct from the existing sourcing/IE execution quote.
-- Enrol only newly inserted formal orders. Historical budgets are not certified.
CREATE TABLE digital_commercial_order_rules (
 production_order_id uuid PRIMARY KEY REFERENCES digital_production_orders(production_order_id),
 policy text NOT NULL DEFAULT 'quote_v1' CHECK(policy='quote_v1'),
 adopted_by uuid NOT NULL REFERENCES app_users(id),
 adopted_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- source 0267_customer_quotation_budget_basis 2
CREATE FUNCTION enrol_customer_quotation_policy() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO digital_commercial_order_rules(production_order_id,adopted_by) VALUES(NEW.production_order_id,NEW.created_by);
 RETURN NEW;
END $$;

-- source 0267_customer_quotation_budget_basis 3
CREATE TRIGGER digital_customer_quotation_policy AFTER INSERT ON digital_production_orders
 FOR EACH ROW EXECUTE FUNCTION enrol_customer_quotation_policy();

-- source 0267_customer_quotation_budget_basis 4
CREATE TRIGGER digital_commercial_rule_immutable BEFORE UPDATE OR DELETE ON digital_commercial_order_rules
 FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0267_customer_quotation_budget_basis 5
CREATE TABLE digital_quotation_documents (
 quote_id uuid PRIMARY KEY,
 source_id uuid UNIQUE REFERENCES digital_production_sources(source_id),
 production_order_id uuid UNIQUE REFERENCES digital_production_orders(production_order_id),
 version integer NOT NULL CHECK(version>0),
 document jsonb NOT NULL CHECK(jsonb_typeof(document)='object'),
 assignments jsonb NOT NULL CHECK(jsonb_typeof(assignments)='array'),
 consumption_sources jsonb NOT NULL DEFAULT '{}' CHECK(jsonb_typeof(consumption_sources)='object'),
 price_sources jsonb NOT NULL DEFAULT '{}' CHECK(jsonb_typeof(price_sources)='object'),
 confirmed_version integer,
 updated_by uuid NOT NULL REFERENCES app_users(id),
 updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(production_order_id,quote_id),
 CHECK(num_nonnulls(source_id,production_order_id)>=1)
);

-- source 0267_customer_quotation_budget_basis 6
CREATE TABLE digital_quotation_versions (
 quote_id uuid NOT NULL REFERENCES digital_quotation_documents(quote_id),
 version integer NOT NULL CHECK(version>0),
 document jsonb NOT NULL CHECK(jsonb_typeof(document)='object'),
 assignments jsonb NOT NULL CHECK(jsonb_typeof(assignments)='array'),
 consumption_sources jsonb NOT NULL CHECK(jsonb_typeof(consumption_sources)='object'),
 price_sources jsonb NOT NULL CHECK(jsonb_typeof(price_sources)='object'),
 confirmation jsonb NOT NULL CHECK(jsonb_typeof(confirmation)='object'),
 customer_code text NOT NULL REFERENCES digital_production_customers(code),
 confirmed_quote_total numeric(44,12) NOT NULL CHECK(confirmed_quote_total>=0),
 confirmed_by_internal uuid NOT NULL REFERENCES app_users(id),
 recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CHECK(confirmed_quote_total=(confirmation->>'customerConfirmedTotal')::numeric),
 CHECK(customer_code=confirmation->>'customerCode'),
 CHECK(confirmation->>'sourceField'='customerConfirmedTotal' AND confirmation->>'sourceKind'='explicit_customer_confirmation' AND confirmation->>'templateVersion'='online-quotation-v1'),
 PRIMARY KEY(quote_id,version)
);

-- source 0267_customer_quotation_budget_basis 7
ALTER TABLE digital_quotation_documents ADD CONSTRAINT quotation_confirmed_version_fk
 FOREIGN KEY(quote_id,confirmed_version) REFERENCES digital_quotation_versions(quote_id,version);

-- source 0267_customer_quotation_budget_basis 8
CREATE TRIGGER digital_quotation_version_immutable BEFORE UPDATE OR DELETE ON digital_quotation_versions
 FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0267_customer_quotation_budget_basis 9
CREATE FUNCTION guard_quotation_resource() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'quotation history is retained' USING ERRCODE='55000'; END IF;
 IF TG_OP='UPDATE' AND (NEW.quote_id<>OLD.quote_id OR NEW.source_id IS DISTINCT FROM OLD.source_id
    OR (OLD.production_order_id IS NOT NULL AND NEW.production_order_id IS DISTINCT FROM OLD.production_order_id)) THEN
   RAISE EXCEPTION 'quotation resource cannot be rebound' USING ERRCODE='23514';
 END IF;
 IF NEW.source_id IS NOT NULL AND NEW.production_order_id IS NOT NULL AND NOT EXISTS(
   SELECT 1 FROM digital_production_orders WHERE production_order_id=NEW.production_order_id AND source_id=NEW.source_id
 ) THEN RAISE EXCEPTION 'quotation source/order mismatch' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;

-- source 0267_customer_quotation_budget_basis 10
CREATE TRIGGER digital_quotation_resource_guard BEFORE INSERT OR UPDATE OR DELETE ON digital_quotation_documents
 FOR EACH ROW EXECUTE FUNCTION guard_quotation_resource();

-- source 0267_customer_quotation_budget_basis 11
CREATE TABLE digital_budget_quote_conversions (
 production_order_id uuid NOT NULL REFERENCES digital_production_orders(production_order_id),
 quote_id uuid NOT NULL,
 quote_version integer NOT NULL,
 created_budget_version integer NOT NULL CHECK(created_budget_version>0),
 created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(production_order_id,quote_id,quote_version),
 FOREIGN KEY(production_order_id,quote_id) REFERENCES digital_quotation_documents(production_order_id,quote_id),
 FOREIGN KEY(quote_id,quote_version) REFERENCES digital_quotation_versions(quote_id,version)
);

-- source 0267_customer_quotation_budget_basis 12
CREATE TRIGGER digital_budget_conversion_immutable BEFORE UPDATE OR DELETE ON digital_budget_quote_conversions
 FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0267_customer_quotation_budget_basis 13
ALTER TABLE digital_budget_documents ADD COLUMN quote_id uuid;

-- source 0267_customer_quotation_budget_basis 14
ALTER TABLE digital_budget_documents ADD COLUMN quote_version integer;

-- source 0267_customer_quotation_budget_basis 15
ALTER TABLE digital_budget_documents ADD CONSTRAINT budget_quote_basis_fk FOREIGN KEY(production_order_id,quote_id,quote_version)
 REFERENCES digital_budget_quote_conversions(production_order_id,quote_id,quote_version);

-- source 0267_customer_quotation_budget_basis 16
ALTER TABLE digital_budget_documents ADD CHECK((quote_id IS NULL)=(quote_version IS NULL));

-- source 0267_customer_quotation_budget_basis 17
ALTER TABLE digital_budget_versions ADD COLUMN quote_id uuid;

-- source 0267_customer_quotation_budget_basis 18
ALTER TABLE digital_budget_versions ADD COLUMN quote_version integer;

-- source 0267_customer_quotation_budget_basis 19
ALTER TABLE digital_budget_versions ADD COLUMN budget_comparable_total numeric(44,12);

-- source 0267_customer_quotation_budget_basis 20
ALTER TABLE digital_budget_versions ADD COLUMN confirmed_quote_total numeric(44,12);

-- source 0267_customer_quotation_budget_basis 21
ALTER TABLE digital_budget_versions ADD CONSTRAINT published_budget_quote_basis_fk FOREIGN KEY(production_order_id,quote_id,quote_version)
 REFERENCES digital_budget_quote_conversions(production_order_id,quote_id,quote_version);

-- source 0267_customer_quotation_budget_basis 22
ALTER TABLE digital_budget_versions ADD CHECK((quote_id IS NULL AND quote_version IS NULL AND budget_comparable_total IS NULL AND confirmed_quote_total IS NULL)
 OR (quote_id IS NOT NULL AND quote_version IS NOT NULL AND budget_comparable_total IS NOT NULL AND confirmed_quote_total IS NOT NULL AND budget_comparable_total>=0 AND confirmed_quote_total>=budget_comparable_total));

-- source 0267_customer_quotation_budget_basis 23
CREATE FUNCTION guard_customer_quotation_budget_publication() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM digital_commercial_order_rules WHERE production_order_id=NEW.production_order_id) THEN
  IF NEW.quote_id IS NULL OR NOT EXISTS(
   SELECT 1 FROM digital_quotation_documents q JOIN digital_quotation_versions v ON v.quote_id=q.quote_id AND v.version=q.confirmed_version
    JOIN digital_production_orders o ON o.production_order_id=q.production_order_id AND o.customer_code=v.customer_code
   WHERE q.production_order_id=NEW.production_order_id AND q.quote_id=NEW.quote_id AND q.confirmed_version=NEW.quote_version
     AND v.confirmed_quote_total=NEW.confirmed_quote_total
  ) OR NEW.budget_comparable_total IS NULL OR NEW.budget_comparable_total>NEW.confirmed_quote_total THEN
   RAISE EXCEPTION 'new budget requires current confirmed customer quotation within limit' USING ERRCODE='23514';
  END IF;
 END IF;
 RETURN NEW;
END $$;

-- source 0267_customer_quotation_budget_basis 24
CREATE TRIGGER customer_quotation_budget_publication BEFORE INSERT ON digital_budget_versions
 FOR EACH ROW EXECUTE FUNCTION guard_customer_quotation_budget_publication();

-- source 0268_development_technical_evidence 1
-- Approved development rules. No historical source/task is enrolled or marked complete.
CREATE TABLE digital_development_cycle_standards (
 version integer PRIMARY KEY CHECK(version>0), values_json jsonb NOT NULL CHECK(jsonb_typeof(values_json)='object'),
 changed_by uuid REFERENCES app_users(id), reason text NOT NULL CHECK(length(btrim(reason))>0),
 recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- source 0268_development_technical_evidence 3
CREATE TABLE digital_development_technical_enrollments (
 source_id uuid PRIMARY KEY REFERENCES digital_production_sources(source_id),
 rule_version text NOT NULL CHECK(rule_version='development-20261031.1'),
 policy_version integer NOT NULL REFERENCES digital_development_cycle_standards(version),
 values_json jsonb NOT NULL CHECK(jsonb_typeof(values_json)='object'),
 created_by uuid NOT NULL REFERENCES app_users(id), event_key text NOT NULL UNIQUE,
 recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- source 0268_development_technical_evidence 4
CREATE TABLE digital_development_cycle_rounds (
 source_id uuid NOT NULL REFERENCES digital_development_technical_enrollments(source_id),
 round_number integer NOT NULL CHECK(round_number>0), published_at timestamptz NOT NULL,
 policy_version integer NOT NULL REFERENCES digital_development_cycle_standards(version),
 values_json jsonb NOT NULL CHECK(jsonb_typeof(values_json)='object'),
 internal_wash_minutes numeric NOT NULL CHECK(internal_wash_minutes>0),
 warning_ratio numeric NOT NULL CHECK(warning_ratio>0 AND warning_ratio<1),
 created_by uuid NOT NULL REFERENCES app_users(id), recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(source_id,round_number)
);

-- source 0268_development_technical_evidence 5
CREATE TABLE digital_development_urgent_events (
 source_id uuid NOT NULL,round_number integer NOT NULL,revision integer NOT NULL CHECK(revision>0),
 action text NOT NULL CHECK(action IN ('request','approve','reject')),reason text NOT NULL CHECK(length(btrim(reason))>0),
 actor_id uuid NOT NULL REFERENCES app_users(id), occurred_at timestamptz NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,PRIMARY KEY(source_id,round_number,revision),
 FOREIGN KEY(source_id,round_number) REFERENCES digital_development_cycle_rounds(source_id,round_number)
);

-- source 0268_development_technical_evidence 6
CREATE TABLE digital_development_artifact_heads (
 artifact_set_id uuid PRIMARY KEY,source_id uuid NOT NULL REFERENCES digital_production_sources(source_id),
 round_number integer NOT NULL CHECK(round_number>0),scope_ref text NOT NULL CHECK(length(btrim(scope_ref)) BETWEEN 1 AND 100),
 current_version integer NOT NULL CHECK(current_version>0),published_version integer CHECK(published_version>0 AND published_version<=current_version),
 UNIQUE(source_id,round_number,scope_ref),UNIQUE(artifact_set_id,source_id,round_number,scope_ref)
);

-- source 0268_development_technical_evidence 7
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

-- source 0268_development_technical_evidence 8
CREATE TABLE digital_development_artifact_inheritances (
 source_id uuid NOT NULL REFERENCES digital_production_sources(source_id),round_number integer NOT NULL CHECK(round_number>0),scope_ref text NOT NULL,
 artifact_set_id uuid NOT NULL,artifact_version integer NOT NULL,created_by uuid NOT NULL REFERENCES app_users(id),created_at timestamptz NOT NULL,
 adopted_document_fingerprint char(64) NOT NULL CHECK(adopted_document_fingerprint ~ '^[0-9a-f]{64}$'),
 PRIMARY KEY(source_id,round_number,scope_ref),FOREIGN KEY(artifact_set_id,artifact_version) REFERENCES digital_development_artifact_versions(artifact_set_id,version)
);

-- source 0268_development_technical_evidence 9
ALTER TABLE digital_development_artifact_heads ADD CONSTRAINT development_artifact_current_version
 FOREIGN KEY(artifact_set_id,current_version) REFERENCES digital_development_artifact_versions(artifact_set_id,version) DEFERRABLE INITIALLY DEFERRED;

-- source 0268_development_technical_evidence 10
ALTER TABLE digital_development_artifact_heads ADD CONSTRAINT development_artifact_published_version
 FOREIGN KEY(artifact_set_id,published_version) REFERENCES digital_development_artifact_versions(artifact_set_id,version) DEFERRABLE INITIALLY DEFERRED;

-- source 0268_development_technical_evidence 11
CREATE TABLE digital_development_final_comments (
 comment_id uuid PRIMARY KEY,source_id uuid NOT NULL REFERENCES digital_production_sources(source_id),
 round_number integer NOT NULL CHECK(round_number>0),scope_ref text NOT NULL CHECK(length(btrim(scope_ref)) BETWEEN 1 AND 100),
 version integer NOT NULL CHECK(version>0),is_final boolean NOT NULL,decision text NOT NULL CHECK(decision IN ('approved','changes_required')),
 customer_code text,text_value text NOT NULL CHECK(length(btrim(text_value))>0),evidence_refs uuid[] NOT NULL,
 evidence_note text NOT NULL CHECK(length(btrim(evidence_note))>0),occurred_at timestamptz,recorded_at timestamptz NOT NULL,
 recorded_by uuid NOT NULL REFERENCES app_users(id),
 UNIQUE(source_id,round_number,scope_ref,version),UNIQUE(comment_id,source_id,round_number,scope_ref,version)
);

-- source 0268_development_technical_evidence 12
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

-- source 0268_development_technical_evidence 13
CREATE TABLE digital_development_size_review_results (
 review_id uuid PRIMARY KEY REFERENCES digital_development_size_review_requests(review_id),
 version integer NOT NULL DEFAULT 2 CHECK(version=2),decision text NOT NULL CHECK(decision IN ('reuse','revise')),
 artifact_set_id uuid NOT NULL,artifact_version integer NOT NULL,
 note text NOT NULL CHECK(length(btrim(note))>0),reviewed_by uuid NOT NULL REFERENCES app_users(id),reviewed_at timestamptz NOT NULL,
 FOREIGN KEY(artifact_set_id,artifact_version) REFERENCES digital_development_artifact_versions(artifact_set_id,version)
);

-- source 0268_development_technical_evidence 14
CREATE TABLE digital_development_technical_templates (
 template_id uuid NOT NULL,version integer NOT NULL CHECK(version>0),customer_code text NOT NULL,
 body jsonb NOT NULL CHECK(jsonb_typeof(body)='object'),reason text NOT NULL CHECK(length(btrim(reason))>0),
 created_by uuid NOT NULL REFERENCES app_users(id),created_at timestamptz NOT NULL,PRIMARY KEY(template_id,version)
);

-- source 0268_development_technical_evidence 15
CREATE TABLE digital_development_technical_material_decisions (
 source_id uuid NOT NULL REFERENCES digital_production_sources(source_id),round_number integer NOT NULL CHECK(round_number>0),
 material_id uuid NOT NULL,version integer NOT NULL CHECK(version>0),high_temperature_required boolean,
 basis text NOT NULL CHECK(length(btrim(basis))>0),supplier_evidence_ids uuid[] NOT NULL,
 warp_shrink_percent numeric(18,6) CHECK(warp_shrink_percent BETWEEN 0 AND 100),
 weft_shrink_percent numeric(18,6) CHECK(weft_shrink_percent BETWEEN 0 AND 100),
 created_by uuid NOT NULL REFERENCES app_users(id),created_at timestamptz NOT NULL,
 PRIMARY KEY(source_id,round_number,material_id,version)
);

-- source 0268_development_technical_evidence 16
CREATE TABLE digital_development_external_intervals (
 interval_id uuid NOT NULL,version integer NOT NULL CHECK(version>0),source_id uuid NOT NULL REFERENCES digital_production_sources(source_id),
 round_number integer NOT NULL CHECK(round_number>0),kind text NOT NULL CHECK(kind IN ('工艺','外洗','外部纸样')),
 source_task_id uuid REFERENCES digital_production_tasks(task_id),external_pattern_request_id uuid,
 departed_at timestamptz,returned_at timestamptz,time_quality text NOT NULL CHECK(time_quality IN ('现场登记','补报未核实','已核实','缺失')),
 evidence_note text NOT NULL DEFAULT '' CHECK(length(evidence_note)<=2000),actor_id uuid NOT NULL REFERENCES app_users(id),recorded_at timestamptz NOT NULL,
 PRIMARY KEY(interval_id,version),CHECK(returned_at IS NULL OR departed_at IS NOT NULL AND returned_at>=departed_at)
);

-- source 0268_development_technical_evidence 17
CREATE TABLE digital_development_patch_issues (
 issue_id uuid PRIMARY KEY,source_id uuid NOT NULL REFERENCES digital_production_sources(source_id),
 round_number integer NOT NULL CHECK(round_number>0),tail_task_id uuid NOT NULL UNIQUE REFERENCES digital_production_tasks(task_id),
 payload jsonb NOT NULL CHECK(jsonb_typeof(payload)='object'),created_by uuid NOT NULL REFERENCES app_users(id),created_at timestamptz NOT NULL
);

-- source 0268_development_technical_evidence 18
CREATE TABLE digital_development_patch_decisions (
 issue_id uuid PRIMARY KEY REFERENCES digital_development_patch_issues(issue_id),version integer NOT NULL DEFAULT 2 CHECK(version=2),
 decision text NOT NULL CHECK(decision IN ('patch','new_round')),reusable_artifacts boolean NOT NULL,
 reason text NOT NULL CHECK(length(btrim(reason))>0),decided_by uuid NOT NULL REFERENCES app_users(id),decided_at timestamptz NOT NULL,
 CHECK(decision<>'patch' OR reusable_artifacts)
);

-- source 0268_development_technical_evidence 19
CREATE TABLE digital_development_patch_native_rounds (
 issue_id uuid PRIMARY KEY REFERENCES digital_development_patch_decisions(issue_id),
 native_round_id uuid NOT NULL UNIQUE REFERENCES pattern_room_rounds(round_id)
);

-- source 0268_development_technical_evidence 20
CREATE TABLE digital_development_patch_tasks (
 issue_id uuid NOT NULL REFERENCES digital_development_patch_issues(issue_id),purpose text NOT NULL CHECK(purpose IN ('work','tail','confirmation')),
 task_id uuid NOT NULL UNIQUE REFERENCES digital_production_tasks(task_id),PRIMARY KEY(issue_id,purpose)
);

-- source 0268_development_technical_evidence 21
CREATE TABLE digital_development_preparation_basis (
 source_id uuid NOT NULL REFERENCES digital_production_sources(source_id),round_number integer NOT NULL CHECK(round_number>0),version integer NOT NULL CHECK(version>0),
 basis text NOT NULL CHECK(basis IN ('first_development','confirmed_repeat')),final_fabric boolean NOT NULL,final_craft boolean NOT NULL,
 sample_evidence_ids uuid[] NOT NULL,customer_fabric_evidence_ids uuid[] NOT NULL,note text NOT NULL,
 created_by uuid NOT NULL REFERENCES app_users(id),created_at timestamptz NOT NULL,PRIMARY KEY(source_id,round_number,version)
);

-- source 0268_development_technical_evidence 22
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['digital_development_cycle_standards','digital_development_technical_enrollments','digital_development_cycle_rounds',
  'digital_development_urgent_events','digital_development_artifact_versions','digital_development_artifact_inheritances','digital_development_final_comments','digital_development_size_review_requests',
  'digital_development_size_review_results','digital_development_technical_templates','digital_development_technical_material_decisions',
  'digital_development_external_intervals','digital_development_patch_issues','digital_development_patch_decisions','digital_development_patch_native_rounds',
  'digital_development_patch_tasks','digital_development_preparation_basis'] LOOP
  EXECUTE format('CREATE TRIGGER immutable_history BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable()',t);
 END LOOP;
END $$;

-- source 0268_development_technical_evidence 23
CREATE FUNCTION guard_development_artifact_head_identity() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='DELETE' OR ROW(NEW.artifact_set_id,NEW.source_id,NEW.round_number,NEW.scope_ref) IS DISTINCT FROM ROW(OLD.artifact_set_id,OLD.source_id,OLD.round_number,OLD.scope_ref)
  OR NEW.current_version<>OLD.current_version+1 THEN RAISE EXCEPTION 'artifact identity/history cannot be rewritten' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;

-- source 0268_development_technical_evidence 24
CREATE TRIGGER development_artifact_head_identity BEFORE UPDATE OR DELETE ON digital_development_artifact_heads
 FOR EACH ROW EXECUTE FUNCTION guard_development_artifact_head_identity();

-- source 0268_development_technical_evidence 25
CREATE FUNCTION guard_development_technical_scope() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r record; a record; BEGIN
 IF TG_TABLE_NAME='digital_development_artifact_versions' THEN
  IF NOT EXISTS(SELECT 1 FROM digital_production_tasks t JOIN digital_production_task_access p USING(task_id)
    WHERE t.task_id=NEW.task_id AND p.source_id=NEW.source_id AND t.route_version=NEW.round_number
      AND p.task_kind IN ('development_pattern','development_size_review')) THEN
   RAISE EXCEPTION 'artifact task scope mismatch' USING ERRCODE='23514'; END IF;
 ELSIF TG_TABLE_NAME='digital_development_size_review_requests' THEN
  IF NOT EXISTS(SELECT 1 FROM digital_development_final_comments c JOIN digital_production_task_access p ON p.task_id=NEW.task_id
    JOIN digital_production_tasks t ON t.task_id=p.task_id WHERE c.comment_id=NEW.final_comment_id AND c.is_final
      AND p.source_id=NEW.source_id AND t.route_version=NEW.round_number AND p.task_kind='development_size_review') THEN
   RAISE EXCEPTION 'review requires a final comment and its own task' USING ERRCODE='23514'; END IF;
 ELSIF TG_TABLE_NAME='digital_development_size_review_results' THEN
  SELECT * INTO r FROM digital_development_size_review_requests WHERE review_id=NEW.review_id;
  SELECT * INTO a FROM digital_development_artifact_versions WHERE artifact_set_id=NEW.artifact_set_id AND version=NEW.artifact_version;
  IF r IS NULL OR a IS NULL OR a.status<>'published' OR (ROW(r.source_id,r.round_number,r.scope_ref) IS DISTINCT FROM ROW(a.source_id,a.round_number,a.scope_ref) AND NOT EXISTS(
    SELECT 1 FROM digital_development_artifact_inheritances i WHERE i.source_id=r.source_id AND i.round_number=r.round_number AND i.scope_ref=r.scope_ref
     AND i.artifact_set_id=a.artifact_set_id AND i.artifact_version=a.version)) THEN
   RAISE EXCEPTION 'review artifact scope mismatch' USING ERRCODE='23514'; END IF;
 END IF;
 RETURN NEW;
END $$;

-- source 0268_development_technical_evidence 26
CREATE TRIGGER development_artifact_scope BEFORE INSERT ON digital_development_artifact_versions FOR EACH ROW EXECUTE FUNCTION guard_development_technical_scope();

-- source 0268_development_technical_evidence 27
CREATE TRIGGER development_review_request_scope BEFORE INSERT ON digital_development_size_review_requests FOR EACH ROW EXECUTE FUNCTION guard_development_technical_scope();

-- source 0268_development_technical_evidence 28
CREATE TRIGGER development_review_result_scope BEFORE INSERT ON digital_development_size_review_results FOR EACH ROW EXECUTE FUNCTION guard_development_technical_scope();

-- source 0268_development_technical_evidence 29
ALTER TABLE attachments DROP CONSTRAINT attachments_mime_type_check,
 ADD CONSTRAINT attachments_mime_type_check CHECK(mime_type IN ('image/jpeg','image/png','image/webp','application/pdf','application/octet-stream'));

-- source 0268_development_technical_evidence 30
ALTER TABLE digital_development_upload_purposes DROP CONSTRAINT digital_development_upload_purposes_purpose_check,
 DROP CONSTRAINT digital_development_upload_task_check,
 ADD CONSTRAINT digital_development_upload_purposes_purpose_check CHECK(purpose IN ('工艺开发板','面料报告','车板成果','纸样成果','尾查照片','外部纸样','定位图','工艺回样照片','客户评语依据','补做成果')),
 ADD CONSTRAINT digital_development_upload_task_check CHECK((purpose IN ('车板成果','纸样成果','尾查照片','定位图','工艺回样照片','补做成果'))=(task_id IS NOT NULL));

-- source 0268_development_technical_evidence 32
ALTER TABLE digital_development_route_facts DROP CONSTRAINT digital_development_route_facts_kind_check,
 ADD CONSTRAINT digital_development_route_facts_kind_check CHECK(kind IN ('发工艺','工艺完成','工艺确认','转交车板','车板完成','洗前检查','洗水送出','洗水完成','尾查通过','尾查退回','最终设计确认','寄出','客户样板确认','定位图确认','补做完成'));

-- source 0269_series_plans_short_lead 1
-- Additive planning/approval evidence. Never rewrite customer promises, native facts or old SLA snapshots.
CREATE TABLE digital_series_profiles (
 config_key text NOT NULL, customer_code text REFERENCES digital_production_customers(code), version integer NOT NULL CHECK(version>0),
 month_offset integer NOT NULL CHECK(month_offset BETWEEN -12 AND 0), shipping_day integer CHECK(shipping_day BETWEEN 1 AND 31),
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 1000), created_by uuid NOT NULL REFERENCES app_users(id),
 recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(config_key,version), CHECK(config_key=coalesce(customer_code,'*'))
);

-- source 0269_series_plans_short_lead 2
CREATE TABLE digital_series_context_changes (
 change_id uuid PRIMARY KEY, production_order_id uuid NOT NULL REFERENCES production_order_roots(production_order_id), order_version integer NOT NULL CHECK(order_version>0),
 before_json jsonb NOT NULL, after_json jsonb NOT NULL, reason text NOT NULL, created_by uuid NOT NULL REFERENCES app_users(id),
 business_time jsonb NOT NULL, audit_event_id uuid NOT NULL REFERENCES audit_events(id), recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(production_order_id,order_version)
);

-- source 0269_series_plans_short_lead 3
CREATE TABLE digital_series_plans (
 plan_id uuid PRIMARY KEY, production_order_id uuid NOT NULL REFERENCES production_order_roots(production_order_id), revision integer NOT NULL CHECK(revision>0),
 planned_shipping_date date NOT NULL, route text NOT NULL CHECK(route IN ('A','B')), snapshot_json jsonb NOT NULL, source_revisions jsonb NOT NULL,
 created_by uuid NOT NULL REFERENCES app_users(id), business_time jsonb NOT NULL, audit_event_id uuid NOT NULL REFERENCES audit_events(id),
 recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE(production_order_id,revision),
 CHECK(jsonb_typeof(snapshot_json)='object' AND snapshot_json ? 'revision' AND snapshot_json->>'revision'=revision::text),
 CHECK(jsonb_typeof(source_revisions)='object')
);

-- source 0269_series_plans_short_lead 4
CREATE TABLE digital_series_requests (
 request_id uuid PRIMARY KEY, production_order_id uuid NOT NULL REFERENCES production_order_roots(production_order_id),
 expected_plan_revision integer NOT NULL CHECK(expected_plan_revision>=0), order_version integer NOT NULL CHECK(order_version>0),
 input_json jsonb NOT NULL, candidate_date date, reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 1000),
 requested_by uuid NOT NULL REFERENCES app_users(id), business_time jsonb NOT NULL, audit_event_id uuid NOT NULL REFERENCES audit_events(id),
 recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- source 0269_series_plans_short_lead 5
CREATE TABLE digital_series_request_decisions (
 request_id uuid PRIMARY KEY REFERENCES digital_series_requests(request_id), approved boolean NOT NULL, plan_id uuid REFERENCES digital_series_plans(plan_id),
 reason text NOT NULL, decided_by uuid NOT NULL REFERENCES app_users(id), audit_event_id uuid NOT NULL REFERENCES audit_events(id),
 business_time jsonb NOT NULL, recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CHECK(approved=(plan_id IS NOT NULL))
);

-- source 0269_series_plans_short_lead 6
CREATE TABLE digital_series_source_events (
 event_id uuid PRIMARY KEY, production_order_id uuid NOT NULL REFERENCES production_order_roots(production_order_id),
 node_key text NOT NULL CHECK(node_key IN ('design_handover','material_investment','fabric_receipt','color_confirmation','client_sample_approval','accessories_ready','style_label_ready','processing_dispatch','planned_shipment')),
 scope_ref text NOT NULL CHECK(length(scope_ref) BETWEEN 1 AND 150), source_domain text NOT NULL CHECK(source_domain IN ('development','bulk-preparation','production-instruction','cutting','factory-flow','receiving')),
 source_record_id uuid NOT NULL, source_version integer NOT NULL CHECK(source_version>0), occurred_at timestamptz, occurred_date date,
 precision text NOT NULL CHECK(precision IN ('instant','date','unknown')), supersedes_event_id uuid REFERENCES digital_series_source_events(event_id),
 voided boolean NOT NULL, reason text NOT NULL, created_by uuid NOT NULL REFERENCES app_users(id), business_time jsonb NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(production_order_id,node_key,scope_ref,source_version),
 CHECK(CASE precision WHEN 'instant' THEN occurred_at IS NOT NULL AND occurred_date IS NULL WHEN 'date' THEN occurred_date IS NOT NULL AND occurred_at IS NULL ELSE occurred_at IS NULL AND occurred_date IS NULL END)
);

-- source 0269_series_plans_short_lead 7
CREATE TABLE digital_short_lead_requests (
 request_id uuid PRIMARY KEY, source_id uuid REFERENCES digital_production_sources(source_id), customer_code text NOT NULL REFERENCES digital_production_customers(code),
 design_style_no text NOT NULL, facts_hash char(64) NOT NULL, order_facts jsonb NOT NULL, commitment_day date NOT NULL, minimum_normal_date date NOT NULL,
 source_document_version integer, source_document_fingerprint char(64), source_document_status text CHECK(source_document_status IN ('draft','published')), reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 1000), requested_by uuid NOT NULL REFERENCES app_users(id),
 business_time jsonb NOT NULL, audit_event_id uuid NOT NULL REFERENCES audit_events(id), recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CHECK(minimum_normal_date=commitment_day+30), CHECK(jsonb_typeof(order_facts)='object'),
 CHECK((source_document_version IS NULL AND source_document_fingerprint IS NULL AND source_document_status IS NULL) OR (source_id IS NOT NULL AND source_document_version IS NOT NULL AND source_document_fingerprint IS NOT NULL AND source_document_status IS NOT NULL))
);

-- source 0269_series_plans_short_lead 8
CREATE TABLE digital_short_lead_decisions (
 request_id uuid PRIMARY KEY REFERENCES digital_short_lead_requests(request_id), approved boolean NOT NULL, reason text NOT NULL,
 decided_by uuid NOT NULL REFERENCES app_users(id), authority text NOT NULL CHECK(authority IN ('owner_group','root_superuser')),
 business_time jsonb NOT NULL, audit_event_id uuid NOT NULL REFERENCES audit_events(id), recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- source 0269_series_plans_short_lead 9
CREATE TABLE digital_short_lead_consumptions (
 production_order_id uuid PRIMARY KEY REFERENCES production_order_roots(production_order_id), request_id uuid NOT NULL REFERENCES digital_short_lead_decisions(request_id),
 facts_hash char(64) NOT NULL, commitment_day date NOT NULL, consumed_by uuid NOT NULL REFERENCES app_users(id), business_time jsonb NOT NULL,
 creation_event_id uuid NOT NULL REFERENCES audit_events(id), recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(request_id)
);

-- source 0269_series_plans_short_lead 10
CREATE INDEX series_requests_order ON digital_series_requests(production_order_id,recorded_at);

-- source 0269_series_plans_short_lead 11
CREATE INDEX series_events_order_scope ON digital_series_source_events(production_order_id,node_key,scope_ref,recorded_at);

-- source 0269_series_plans_short_lead 12
CREATE INDEX short_lead_source ON digital_short_lead_requests(source_id,requested_by,recorded_at);

-- source 0269_series_plans_short_lead 13
CREATE FUNCTION guard_series_evidence_scope() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE p digital_series_source_events; r digital_short_lead_requests; o digital_production_orders;
BEGIN
 IF TG_TABLE_NAME='digital_series_source_events' THEN
  PERFORM pg_advisory_xact_lock(hashtextextended('series-event:'||NEW.production_order_id::text||':'||NEW.node_key||':'||NEW.scope_ref,0));
  SELECT * INTO p FROM digital_series_source_events WHERE production_order_id=NEW.production_order_id AND node_key=NEW.node_key AND scope_ref=NEW.scope_ref ORDER BY source_version DESC LIMIT 1;
  IF p.event_id IS NOT NULL THEN
   IF NEW.supersedes_event_id IS DISTINCT FROM p.event_id OR ROW(p.source_domain,p.source_record_id) IS DISTINCT FROM ROW(NEW.source_domain,NEW.source_record_id) OR NEW.source_version<=p.source_version THEN RAISE EXCEPTION 'plan source correction must append to current same-scope head' USING ERRCODE='23514'; END IF;
  ELSIF NEW.supersedes_event_id IS NOT NULL THEN RAISE EXCEPTION 'plan source correction scope mismatch' USING ERRCODE='23514';
  END IF;
 ELSIF TG_TABLE_NAME='digital_series_request_decisions' THEN
  IF NEW.approved THEN
  IF NOT EXISTS(SELECT 1 FROM digital_series_requests rq JOIN digital_series_plans sp ON sp.plan_id=NEW.plan_id WHERE rq.request_id=NEW.request_id AND sp.production_order_id=rq.production_order_id) THEN RAISE EXCEPTION 'plan decision order mismatch' USING ERRCODE='23514'; END IF;
  END IF;
 ELSIF TG_TABLE_NAME='digital_short_lead_consumptions' THEN
  SELECT * INTO r FROM digital_short_lead_requests WHERE request_id=NEW.request_id;
  SELECT * INTO o FROM digital_production_orders WHERE production_order_id=NEW.production_order_id;
  IF r IS NULL OR o IS NULL OR NOT EXISTS(SELECT 1 FROM digital_short_lead_decisions d WHERE d.request_id=r.request_id AND d.approved)
   OR coalesce(r.business_time->>'scenarioId','')<>coalesce(NEW.business_time->>'scenarioId','')
   OR ROW(r.source_id,r.customer_code,r.design_style_no,r.facts_hash,r.commitment_day) IS DISTINCT FROM ROW(o.source_id,o.customer_code,o.design_style_no,NEW.facts_hash,NEW.commitment_day)
  THEN RAISE EXCEPTION 'short commitment approval mismatch' USING ERRCODE='23514'; END IF;
 END IF;
 RETURN NEW;
END $$;

-- source 0269_series_plans_short_lead 14
CREATE TRIGGER series_event_scope BEFORE INSERT ON digital_series_source_events FOR EACH ROW EXECUTE FUNCTION guard_series_evidence_scope();

-- source 0269_series_plans_short_lead 15
CREATE TRIGGER series_decision_scope BEFORE INSERT ON digital_series_request_decisions FOR EACH ROW EXECUTE FUNCTION guard_series_evidence_scope();

-- source 0269_series_plans_short_lead 16
CREATE TRIGGER short_lead_consumption_scope BEFORE INSERT ON digital_short_lead_consumptions FOR EACH ROW EXECUTE FUNCTION guard_series_evidence_scope();

-- source 0269_series_plans_short_lead 17
CREATE FUNCTION forbid_series_history_change() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'series and commitment evidence is append only' USING ERRCODE='55000'; END $$;

-- source 0269_series_plans_short_lead 18
DO $$ DECLARE n text; BEGIN
 FOREACH n IN ARRAY ARRAY['digital_series_profiles','digital_series_context_changes','digital_series_plans','digital_series_requests','digital_series_request_decisions','digital_series_source_events','digital_short_lead_requests','digital_short_lead_decisions','digital_short_lead_consumptions'] LOOP
  EXECUTE format('CREATE TRIGGER series_history_no_edit BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION forbid_series_history_change()',n);
  EXECUTE format('CREATE TRIGGER series_history_no_truncate BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION forbid_series_history_change()',n);
 END LOOP;
END $$;

-- source 0270_production_readiness_materials 1
ALTER TABLE digital_development_technical_material_decisions ADD COLUMN preshrink_method text CHECK(preshrink_method IN ('专业针织预缩','常规梭织预缩','其它经技术确认'));

-- source 0270_production_readiness_materials 2
ALTER TABLE digital_series_source_events ADD COLUMN business_completed boolean NOT NULL DEFAULT true;

-- source 0270_production_readiness_materials 3
-- Native preparation evidence. Existing orders, instructions and completed clocks are not backfilled.
CREATE TABLE digital_preparation_rule_adoptions (
 adoption_id uuid PRIMARY KEY,resource_kind text NOT NULL CHECK(resource_kind IN ('source','order')),resource_id uuid NOT NULL,
 revision integer NOT NULL CHECK(revision>0),rule_version text NOT NULL CHECK(rule_version='production-readiness-20261101'),
 basis_revision text NOT NULL,reason text NOT NULL,standards jsonb NOT NULL,
 acknowledged_by uuid NOT NULL REFERENCES app_users(id),adopted_by uuid NOT NULL REFERENCES app_users(id),
 creation_event_id uuid REFERENCES audit_events(id),business_time jsonb NOT NULL,recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(resource_kind,resource_id,revision)
);

-- source 0270_production_readiness_materials 4
CREATE TABLE digital_preparation_adoption_acknowledgements (
 acknowledgement_id uuid PRIMARY KEY,production_order_id uuid NOT NULL REFERENCES production_order_roots(production_order_id),
 basis_revision text NOT NULL,reason text NOT NULL,actor_id uuid NOT NULL REFERENCES app_users(id),
 business_time jsonb NOT NULL,recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(production_order_id,basis_revision)
);

-- source 0270_production_readiness_materials 5
CREATE TABLE digital_preparation_responsibilities (
 resource_kind text NOT NULL CHECK(resource_kind IN ('source','order')),resource_id uuid NOT NULL,version integer NOT NULL CHECK(version>0),
 warehouse_worker_id uuid REFERENCES app_users(id),color_confirmation_worker_id uuid REFERENCES app_users(id),color_confirmation_role text REFERENCES business_roles(role_code),
 reason text NOT NULL,actor_id uuid NOT NULL REFERENCES app_users(id),occurred_at timestamptz NOT NULL,
 PRIMARY KEY(resource_kind,resource_id,version),CHECK((color_confirmation_worker_id IS NULL)=(color_confirmation_role IS NULL))
);

-- source 0270_production_readiness_materials 6
CREATE TABLE digital_preparation_material_versions (
 record_id uuid NOT NULL,version integer NOT NULL CHECK(version>0),
 resource_kind text NOT NULL CHECK(resource_kind IN ('source','order')),resource_id uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN ('design_handover','material_investment','fabric_receipt','color_confirmation','accessories_ready','style_label_ready')),
 scope_ref text NOT NULL CHECK(length(btrim(scope_ref)) BETWEEN 1 AND 150),
 state text NOT NULL CHECK(state IN ('ready','partial','unknown','withdrawn')),
 occurred_at timestamptz,body jsonb NOT NULL,actor_id uuid NOT NULL REFERENCES app_users(id),recorded_at timestamptz NOT NULL,
 PRIMARY KEY(record_id,version),UNIQUE(resource_kind,resource_id,kind,scope_ref,version),
 CHECK((state IN ('ready','partial'))=(occurred_at IS NOT NULL)),CHECK(jsonb_typeof(body)='object')
);

-- source 0270_production_readiness_materials 7
CREATE INDEX preparation_material_resource ON digital_preparation_material_versions(resource_kind,resource_id,kind,scope_ref,version DESC);

-- source 0270_production_readiness_materials 8
CREATE TABLE digital_preparation_windows (
 window_id uuid PRIMARY KEY,production_order_id uuid NOT NULL REFERENCES production_order_roots(production_order_id),
 kind text NOT NULL CHECK(kind IN ('draft','final')),epoch integer NOT NULL CHECK(epoch>0),
 adoption_id uuid NOT NULL REFERENCES digital_preparation_rule_adoptions(adoption_id),
 started_at timestamptz,due_at timestamptz,minutes integer NOT NULL CHECK(minutes>0),basis_json jsonb NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(production_order_id,kind,epoch),CHECK((started_at IS NULL)=(due_at IS NULL)),
 CHECK(due_at IS NULL OR due_at=started_at+minutes*interval '1 minute')
);

-- source 0270_production_readiness_materials 9
CREATE TABLE digital_preparation_instruction_events (
 event_id uuid PRIMARY KEY,production_order_id uuid NOT NULL REFERENCES production_order_roots(production_order_id),
 kind text NOT NULL CHECK(kind IN ('draft_saved','published')),instruction_version integer NOT NULL CHECK(instruction_version>0),
 occurred_at timestamptz NOT NULL,actor_id uuid NOT NULL REFERENCES app_users(id),body jsonb NOT NULL,
 UNIQUE(production_order_id,kind,instruction_version)
);

-- source 0270_production_readiness_materials 10
CREATE TABLE digital_instruction_preparation_bases (
 production_order_id uuid NOT NULL,instruction_version integer NOT NULL,
 readiness_revision text NOT NULL,technical_revision text NOT NULL,basis_json jsonb NOT NULL,
 PRIMARY KEY(production_order_id,instruction_version),
 FOREIGN KEY(production_order_id,instruction_version) REFERENCES digital_instruction_versions(production_order_id,version)
);

-- source 0270_production_readiness_materials 11
CREATE TABLE digital_instruction_deliveries (
 event_id uuid PRIMARY KEY,production_order_id uuid NOT NULL,instruction_version integer NOT NULL,
 recipient text NOT NULL CHECK(length(btrim(recipient)) BETWEEN 1 AND 200),occurred_at timestamptz NOT NULL,
 note text NOT NULL,evidence_ids uuid[] NOT NULL,actor_id uuid NOT NULL REFERENCES app_users(id),
 recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 FOREIGN KEY(production_order_id,instruction_version) REFERENCES digital_instruction_versions(production_order_id,version)
);

-- source 0270_production_readiness_materials 12
ALTER TABLE digital_bulk_preparations ADD COLUMN supplement_of_preparation_id uuid REFERENCES digital_bulk_preparations(preparation_id), ADD COLUMN clock_origin_preparation_id uuid REFERENCES digital_bulk_preparations(preparation_id);

-- source 0270_production_readiness_materials 13
CREATE TABLE digital_bulk_work_ranges (
 range_id uuid PRIMARY KEY,preparation_id uuid NOT NULL REFERENCES digital_bulk_preparations(preparation_id),
 task_id uuid NOT NULL REFERENCES digital_production_tasks(task_id),kind text NOT NULL CHECK(kind IN ('纸样完成','唛架完成')),
 version integer NOT NULL CHECK(version>0),line_ids uuid[] NOT NULL,complete boolean NOT NULL,pending_material_ids uuid[] NOT NULL,
 note text NOT NULL,evidence_ids uuid[] NOT NULL,basis_json jsonb NOT NULL,actor_id uuid NOT NULL REFERENCES app_users(id),occurred_at timestamptz NOT NULL,
 UNIQUE(preparation_id,kind,version),CHECK(NOT complete OR cardinality(pending_material_ids)=0)
);

-- source 0270_production_readiness_materials 14
CREATE FUNCTION guard_preparation_evidence_identity() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE previous digital_preparation_material_versions; origin audit_events;
BEGIN
 IF NEW.resource_kind='order' THEN
  IF NOT EXISTS(SELECT 1 FROM digital_production_orders WHERE production_order_id=NEW.resource_id) THEN RAISE EXCEPTION 'preparation order missing' USING ERRCODE='23514';END IF;
 ELSE
  IF NOT EXISTS(SELECT 1 FROM digital_production_sources WHERE source_id=NEW.resource_id) THEN RAISE EXCEPTION 'preparation source missing' USING ERRCODE='23514';END IF;
 END IF;
 IF TG_TABLE_NAME='digital_preparation_material_versions' THEN
  PERFORM pg_advisory_xact_lock(hashtextextended('preparation-material:'||NEW.resource_kind||':'||NEW.resource_id::text||':'||NEW.kind||':'||NEW.scope_ref,0));
  SELECT * INTO previous FROM digital_preparation_material_versions WHERE resource_kind=NEW.resource_kind AND resource_id=NEW.resource_id AND kind=NEW.kind AND scope_ref=NEW.scope_ref ORDER BY version DESC LIMIT 1;
  IF previous.record_id IS NULL THEN
   IF NEW.version<>1 THEN RAISE EXCEPTION 'preparation first version must be one' USING ERRCODE='23514';END IF;
  ELSIF NEW.record_id<>previous.record_id OR NEW.version<>previous.version+1 THEN
   RAISE EXCEPTION 'preparation correction must append current same-scope record' USING ERRCODE='23514';
  END IF;
 ELSIF TG_TABLE_NAME='digital_preparation_rule_adoptions' THEN
 IF NEW.creation_event_id IS NOT NULL THEN
  SELECT * INTO origin FROM audit_events WHERE id=NEW.creation_event_id;
  IF origin IS NULL OR origin.entity_id<>NEW.resource_id::text OR origin.actor_id<>NEW.adopted_by OR
   origin.action<>(CASE WHEN NEW.resource_kind='order' THEN 'digital_order_created' ELSE 'digital_source_created' END) THEN
   RAISE EXCEPTION 'preparation enrollment needs its original creation event' USING ERRCODE='23514';
  END IF;
 END IF;
 END IF;
 RETURN NEW;
END $$;

-- source 0270_production_readiness_materials 15
CREATE TRIGGER preparation_material_identity BEFORE INSERT ON digital_preparation_material_versions FOR EACH ROW EXECUTE FUNCTION guard_preparation_evidence_identity();

-- source 0270_production_readiness_materials 16
CREATE TRIGGER preparation_adoption_identity BEFORE INSERT ON digital_preparation_rule_adoptions FOR EACH ROW EXECUTE FUNCTION guard_preparation_evidence_identity();

-- source 0270_production_readiness_materials 17
CREATE TRIGGER preparation_responsibility_identity BEFORE INSERT ON digital_preparation_responsibilities FOR EACH ROW EXECUTE FUNCTION guard_preparation_evidence_identity();

-- source 0270_production_readiness_materials 18
DO $$ DECLARE relation_name text;BEGIN
 FOREACH relation_name IN ARRAY ARRAY['digital_preparation_rule_adoptions','digital_preparation_adoption_acknowledgements','digital_preparation_responsibilities','digital_preparation_material_versions','digital_preparation_windows','digital_preparation_instruction_events','digital_instruction_preparation_bases','digital_instruction_deliveries','digital_bulk_work_ranges'] LOOP
  EXECUTE format('CREATE TRIGGER preparation_evidence_no_edit BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable()',relation_name);
  EXECUTE format('CREATE TRIGGER preparation_evidence_no_truncate BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable()',relation_name);
 END LOOP;
END $$;

-- source 0271_qc_production_progress 1
-- The retired factory receipt/count is not an employee completion or a factory signature.
-- Keep original facts, deadlines and prior state; remove only the current requirement.
CREATE TABLE digital_factory_task_retirements(
 task_id uuid PRIMARY KEY REFERENCES digital_production_tasks(task_id),
 rule_version text NOT NULL CHECK(rule_version='20261101.factory-receipt-retired'),
 previous_state text NOT NULL,
 retired_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- source 0271_qc_production_progress 4
CREATE TRIGGER digital_factory_task_retirement_history BEFORE UPDATE OR DELETE ON digital_factory_task_retirements
 FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0271_qc_production_progress 5
CREATE FUNCTION reject_retired_factory_receipt_task() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.task_kind='factory_material_count' THEN
  RAISE EXCEPTION 'factory receipt/count requirement retired; original records are read-only' USING ERRCODE='55000';
 END IF;
 RETURN NEW;
END; $$;

-- source 0271_qc_production_progress 6
CREATE TRIGGER digital_factory_receipt_task_retired BEFORE INSERT OR UPDATE ON digital_production_task_access
 FOR EACH ROW EXECUTE FUNCTION reject_retired_factory_receipt_task();

-- source 0271_qc_production_progress 7
CREATE FUNCTION reject_retired_factory_receipt_fact() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.kind IN ('工厂到料','到料清点') THEN
  RAISE EXCEPTION 'factory receipt/count recording retired; warehouse dispatch is not factory receipt' USING ERRCODE='55000';
 END IF;
 RETURN NEW;
END; $$;

-- source 0271_qc_production_progress 8
CREATE TRIGGER digital_factory_receipt_fact_retired BEFORE INSERT ON digital_factory_facts
 FOR EACH ROW EXECUTE FUNCTION reject_retired_factory_receipt_fact();

-- source 0271_qc_production_progress 15
CREATE TABLE digital_qc_tracking_starts(
 tracking_id uuid PRIMARY KEY,production_order_id uuid NOT NULL REFERENCES digital_production_orders(production_order_id),
 native_production_id uuid NOT NULL REFERENCES sourcing_production_orders(production_order_id),
 factory_decision_id uuid REFERENCES sourcing_decisions(sourcing_decision_id),
 factory_key text GENERATED ALWAYS AS(COALESCE(factory_decision_id::text,'original')) STORED,
 started_at timestamptz NOT NULL,basis text NOT NULL CHECK(basis IN ('warehouse_dispatch','explicit_supervision','first_progress')),
 warehouse_fact_id uuid REFERENCES digital_factory_facts(fact_id),
 created_by uuid NOT NULL REFERENCES app_users(id),recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 reason text NOT NULL,UNIQUE(native_production_id,factory_key),
 CHECK((basis='warehouse_dispatch')=(warehouse_fact_id IS NOT NULL))
);

-- source 0271_qc_production_progress 16
CREATE TABLE digital_qc_progress_records(
 record_id uuid PRIMARY KEY,tracking_id uuid NOT NULL REFERENCES digital_qc_tracking_starts(tracking_id),
 revision integer NOT NULL CHECK(revision>0),related_progress_id uuid REFERENCES digital_qc_progress_records(record_id),kind text NOT NULL CHECK(kind IN ('progress','photos')),
 collected_at timestamptz,recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 actor_id uuid NOT NULL REFERENCES app_users(id),actor_name text NOT NULL,
 scope_revision text NOT NULL CHECK(scope_revision~'^[0-9a-f]{64}$'),
 observations jsonb NOT NULL CHECK(jsonb_typeof(observations)='array'),
 critical_events text[] NOT NULL DEFAULT '{}',attachment_ids uuid[] NOT NULL DEFAULT '{}',report_ids uuid[] NOT NULL DEFAULT '{}',
 note text NOT NULL DEFAULT '',UNIQUE(tracking_id,revision),
 CHECK((kind='progress' AND related_progress_id IS NULL AND collected_at IS NOT NULL AND jsonb_array_length(observations)>0)
  OR (kind='photos' AND related_progress_id IS NOT NULL AND collected_at IS NULL AND observations='[]'::jsonb AND cardinality(attachment_ids)>0 AND cardinality(report_ids)=0 AND cardinality(critical_events)=0)),
 CHECK(cardinality(critical_events)=0 OR cardinality(attachment_ids)>0)
);

-- source 0271_qc_production_progress 17
CREATE INDEX digital_qc_progress_observation ON digital_qc_progress_records(tracking_id,collected_at DESC,revision DESC) WHERE kind='progress';

-- source 0271_qc_production_progress 18
CREATE TABLE digital_qc_supervision_settings(
 production_order_id uuid NOT NULL REFERENCES digital_production_orders(production_order_id),version integer NOT NULL CHECK(version>0),
 quality_lead_id uuid REFERENCES app_users(id),changed_by uuid NOT NULL REFERENCES app_users(id),
 changed_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,audit_id uuid NOT NULL REFERENCES audit_events(id),
 PRIMARY KEY(production_order_id,version)
);

-- source 0271_qc_production_progress 19
CREATE TRIGGER digital_qc_tracking_history BEFORE UPDATE OR DELETE ON digital_qc_tracking_starts FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0271_qc_production_progress 20
CREATE TRIGGER digital_qc_progress_history BEFORE UPDATE OR DELETE ON digital_qc_progress_records FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0271_qc_production_progress 21
CREATE TRIGGER digital_qc_supervision_history BEFORE UPDATE OR DELETE ON digital_qc_supervision_settings FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0271_qc_production_progress 22
CREATE FUNCTION digital_qc_report_allowed(person uuid,native_order uuid,factory uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS(SELECT 1 FROM digital_production_child_links link
  JOIN digital_production_orders mother USING(production_order_id)
  JOIN digital_production_task_access task USING(production_order_id)
  JOIN digital_production_tasks state USING(task_id)
  JOIN sourcing_production_factory_orders execution ON execution.production_order_id=link.child_id AND execution.factory_decision_id IS NOT DISTINCT FROM factory
  JOIN app_users u ON u.id=task.assignee_id
  JOIN user_role_assignments assignment ON assignment.user_id=u.id AND assignment.role_code='quality_control' AND assignment.revoked_at IS NULL
  JOIN business_roles role ON role.role_code=assignment.role_code AND role.enabled
  JOIN role_capabilities cap ON cap.role_code=role.role_code AND cap.capability='qc-production-progress'
  WHERE link.module='production' AND link.child_id=native_order AND task.task_kind='factory_production_qc' AND task.required_role='quality_control'
   AND state.state<>'cancelled' AND task.assignee_id=person AND u.enabled AND NOT u.manual_access_disabled
   AND EXISTS(SELECT 1 FROM identity_mappings identity WHERE identity.user_id=person AND identity.active AND identity.employed)
   AND member_module_can_write(person,'sourcing')
   AND NOT EXISTS(SELECT 1 FROM digital_production_resource_lifecycle lifecycle WHERE
    (lifecycle.resource_kind='order' AND lifecycle.resource_id=mother.production_order_id OR lifecycle.resource_kind='source' AND lifecycle.resource_id=mother.source_id) AND lifecycle.state<>'active')
   AND NOT EXISTS(SELECT 1 FROM digital_order_closures closure WHERE closure.production_order_id=mother.production_order_id)
 );
$$;

-- source 0271_qc_production_progress 23
CREATE FUNCTION digital_qc_order_report_allowed(person uuid,native_order uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS(SELECT 1 FROM sourcing_production_factory_orders execution WHERE execution.production_order_id=native_order
  AND digital_qc_report_allowed(person,native_order,execution.factory_decision_id));
$$;

-- source 0271_qc_production_progress 24
CREATE TABLE digital_qc_progress_uploads(
 attachment_id uuid PRIMARY KEY REFERENCES attachments(attachment_id),production_order_id uuid NOT NULL REFERENCES digital_production_orders(production_order_id),
 factory_decision_id uuid REFERENCES sourcing_decisions(sourcing_decision_id),scope_revision text NOT NULL,
 actor_id uuid NOT NULL REFERENCES app_users(id),created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- source 0271_qc_production_progress 25
CREATE TRIGGER digital_qc_progress_upload_history BEFORE UPDATE OR DELETE ON digital_qc_progress_uploads FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0271_qc_production_progress 26
CREATE FUNCTION guard_digital_qc_progress_record() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE tracking digital_qc_tracking_starts%ROWTYPE; item jsonb; allocated record;
BEGIN
 SELECT * INTO STRICT tracking FROM digital_qc_tracking_starts WHERE tracking_id=NEW.tracking_id;
 IF NOT access_is_root_actor(NEW.actor_id) AND NOT digital_qc_report_allowed(NEW.actor_id,tracking.native_production_id,tracking.factory_decision_id)
 THEN RAISE EXCEPTION 'QC progress requires current assigned QC scope' USING ERRCODE='55000'; END IF;
 IF NEW.actor_name IS DISTINCT FROM (SELECT display_name FROM app_users WHERE id=NEW.actor_id)
 OR NEW.revision<>COALESCE((SELECT max(revision) FROM digital_qc_progress_records WHERE tracking_id=NEW.tracking_id),0)+1
 OR cardinality(NEW.attachment_ids)<> (SELECT count(DISTINCT attachment_id) FROM unnest(NEW.attachment_ids) attachment_id)
 OR cardinality(NEW.attachment_ids)<>(SELECT count(*) FROM attachments image JOIN digital_qc_progress_uploads claim USING(attachment_id) WHERE attachment_id=ANY(NEW.attachment_ids)
    AND claim.production_order_id=tracking.production_order_id AND claim.factory_decision_id IS NOT DISTINCT FROM tracking.factory_decision_id AND claim.actor_id=NEW.actor_id
    AND uploaded_by=NEW.actor_id AND status='ready' AND entity_type IS NULL AND entity_id IS NULL
    AND mime_type IN ('image/jpeg','image/png','image/webp'))
 THEN RAISE EXCEPTION 'QC progress revision, actor or attachments invalid' USING ERRCODE='55000'; END IF;
 IF NEW.kind='photos' AND NOT EXISTS(SELECT 1 FROM digital_qc_progress_records original WHERE original.record_id=NEW.related_progress_id AND original.tracking_id=NEW.tracking_id AND original.kind='progress')
 THEN RAISE EXCEPTION 'photo supplement requires its original QC progress' USING ERRCODE='55000'; END IF;
 IF cardinality(NEW.report_ids)>0
  AND NOT EXISTS(SELECT 1 FROM effective_sourcing_production_reports report WHERE report.production_order_id=tracking.native_production_id AND report.factory_decision_id IS NOT DISTINCT FROM tracking.factory_decision_id AND quantity>0)
  AND NOT EXISTS(SELECT 1 FROM digital_qc_progress_records prior JOIN attachments photo ON photo.attachment_id=ANY(prior.attachment_ids) AND photo.status='ready' WHERE prior.tracking_id=NEW.tracking_id AND prior.critical_events @> ARRAY['first_piece']::text[])
  AND (NOT NEW.critical_events @> ARRAY['first_piece']::text[] OR cardinality(NEW.attachment_ids)=0)
 THEN RAISE EXCEPTION 'first finished production requires its first-piece photo' USING ERRCODE='23514'; END IF;
 IF jsonb_array_length(NEW.observations)<>(SELECT count(DISTINCT observation->>'lineId') FROM jsonb_array_elements(NEW.observations) observation)
 THEN RAISE EXCEPTION 'duplicate QC progress lines' USING ERRCODE='23514'; END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(NEW.observations) LOOP
  SELECT line.position,line.quantity INTO allocated
   FROM sourcing_production_factory_orders execution
   CROSS JOIN LATERAL sourcing_factory_execution_lines(execution.production_order_id,execution.sourcing_decision_id) line
   JOIN digital_production_child_lines mapping ON mapping.module='production' AND mapping.child_id=execution.production_order_id AND mapping.child_line_key=line.position::text
   WHERE execution.production_order_id=tracking.native_production_id AND execution.factory_decision_id IS NOT DISTINCT FROM tracking.factory_decision_id
    AND mapping.production_order_id=tracking.production_order_id AND mapping.line_id=(item->>'lineId')::uuid;
  IF allocated.position IS NULL OR allocated.quantity<=0 OR allocated.quantity IS DISTINCT FROM (item->>'allocationQuantity')::integer
   OR allocated.position IS DISTINCT FROM (item->>'position')::integer
  THEN RAISE EXCEPTION 'QC progress outside current allocated PO scope' USING ERRCODE='55000'; END IF;
 END LOOP;
 RETURN NEW;
END; $$;

-- source 0271_qc_production_progress 27
CREATE TRIGGER digital_qc_progress_guard BEFORE INSERT ON digital_qc_progress_records FOR EACH ROW EXECUTE FUNCTION guard_digital_qc_progress_record();

-- source 0271_qc_production_progress 28
-- Keep the original quantity/date/state/correction guards; only the exact QC new-report path is added.
CREATE OR REPLACE FUNCTION guard_sourcing_production_report() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE prior sourcing_production_reports%ROWTYPE; current_status text; finished_on date; total bigint; limit_quantity integer;
 audit operation_events%ROWTYPE; is_root boolean;
BEGIN
 -- Use the same case, user, production lock order as factory approvals and API writes.
 PERFORM 1 FROM sourcing_cases WHERE sourcing_case_id=(SELECT sourcing_case_id FROM sourcing_production_orders WHERE production_order_id=NEW.production_order_id) FOR UPDATE;
 PERFORM 1 FROM app_users WHERE id=NEW.actor_id FOR SHARE;
 PERFORM 1 FROM sourcing_production_orders WHERE production_order_id=NEW.production_order_id FOR UPDATE;
 SELECT * INTO audit FROM operation_events WHERE event_id=NEW.operation_event_id;
 is_root := COALESCE(audit.actor_roles @> ARRAY['root_superuser']::text[],false);
 SELECT status,business_date INTO current_status,finished_on FROM sourcing_production_transitions
 WHERE production_order_id=NEW.production_order_id AND factory_decision_id IS NOT DISTINCT FROM NEW.factory_decision_id ORDER BY sequence DESC LIMIT 1;
 IF NEW.business_date>sourcing_production_business_date(NEW.production_order_id,NEW.operation_event_id)
 OR NOT EXISTS(SELECT 1 FROM sourcing_production_transitions dispatch WHERE dispatch.production_order_id=NEW.production_order_id
   AND dispatch.factory_decision_id IS NOT DISTINCT FROM NEW.factory_decision_id AND dispatch.sequence=1 AND dispatch.business_date<=NEW.business_date)
 OR audit.after_state->>'factoryDecisionId' IS DISTINCT FROM NEW.factory_decision_id::text
 OR audit.actor_id IS DISTINCT FROM NEW.actor_id OR audit.entity_id IS DISTINCT FROM NEW.report_id::text
 OR audit.entity_type IS DISTINCT FROM 'sourcing_production_report'
 OR audit.after_state->>'productionOrderId' IS DISTINCT FROM NEW.production_order_id::text
 OR audit.after_state->>'rootReportId' IS DISTINCT FROM NEW.root_report_id::text
 OR (audit.after_state->>'revision')::integer IS DISTINCT FROM NEW.revision
 OR (audit.after_state->>'position')::integer IS DISTINCT FROM NEW.position
 OR (audit.after_state->>'businessDate')::date IS DISTINCT FROM NEW.business_date
 OR (audit.after_state->>'quantity')::integer IS DISTINCT FROM NEW.quantity
 OR NEW.actor_name IS DISTINCT FROM (SELECT display_name FROM app_users WHERE id=NEW.actor_id)
 OR (NEW.revision=1 AND (audit.action IS DISTINCT FROM 'sourcing.production.report' OR current_status<>'in_production'))
 OR (NEW.revision>1 AND (NOT is_root OR audit.action IS DISTINCT FROM 'sourcing.production.correct' OR audit.reason IS DISTINCT FROM NEW.reason))
 OR (NOT is_root AND NOT (
  (audit.authorization_capability='production-reporting' AND audit.actor_roles @> ARRAY['production_reporter']::text[]
   AND sourcing_production_factory_reporter_allowed(NEW.actor_id,NEW.production_order_id,NEW.factory_decision_id))
  OR (NEW.revision=1 AND audit.authorization_capability='qc-production-progress' AND audit.actor_roles @> ARRAY['quality_control']::text[]
   AND digital_qc_report_allowed(NEW.actor_id,NEW.production_order_id,NEW.factory_decision_id)
   AND EXISTS(SELECT 1 FROM digital_qc_progress_records progress JOIN digital_qc_tracking_starts tracking USING(tracking_id)
    WHERE progress.record_id::text=audit.after_state->>'qcProgressRecordId' AND progress.actor_id=NEW.actor_id
     AND progress.kind='progress' AND NEW.report_id=ANY(progress.report_ids)
     AND tracking.native_production_id=NEW.production_order_id AND tracking.factory_decision_id IS NOT DISTINCT FROM NEW.factory_decision_id))
 ))
 THEN RAISE EXCEPTION 'invalid production report authorization or date/state' USING ERRCODE='55000'; END IF;
 IF NEW.revision>1 THEN
   SELECT * INTO prior FROM effective_sourcing_production_reports WHERE root_report_id=NEW.root_report_id;
   IF prior.report_id IS NULL OR prior.revision+1<>NEW.revision OR prior.production_order_id<>NEW.production_order_id
     OR prior.factory_decision_id IS DISTINCT FROM NEW.factory_decision_id OR prior.position<>NEW.position OR (current_status<>'in_production' AND NEW.business_date>
       (SELECT business_date FROM sourcing_production_transitions WHERE production_order_id=NEW.production_order_id AND factory_decision_id IS NOT DISTINCT FROM NEW.factory_decision_id AND status='production_completed'))
   THEN RAISE EXCEPTION 'correction must reference latest original report within completion date' USING ERRCODE='55000'; END IF;
 END IF;
 SELECT COALESCE(sum(quantity),0) INTO total FROM effective_sourcing_production_reports
 WHERE production_order_id=NEW.production_order_id AND position=NEW.position AND factory_decision_id IS NOT DISTINCT FROM NEW.factory_decision_id;
 SELECT line.quantity INTO limit_quantity FROM sourcing_production_orders production
 CROSS JOIN LATERAL sourcing_factory_execution_lines(production.production_order_id,COALESCE(NEW.factory_decision_id,production.sourcing_decision_id)) line
 WHERE production.production_order_id=NEW.production_order_id AND line.position=NEW.position;
 IF limit_quantity IS NULL THEN RAISE EXCEPTION 'unknown factory execution line' USING ERRCODE='23514'; END IF;
 IF total-COALESCE(prior.quantity,0)+NEW.quantity>limit_quantity THEN
   RAISE EXCEPTION 'reported quantity exceeds approved line quantity' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END; $$;

-- source 0272_bulk_preshrink_instruction_choice 1
-- New preparations retain the published instruction's explicit preshrink choice.
-- Existing preparations, instructions, facts, tasks and SLA snapshots are not updated.
ALTER TABLE digital_bulk_preparations DROP CONSTRAINT digital_bulk_workflow_version;

-- source 0272_bulk_preshrink_instruction_choice 2
ALTER TABLE digital_bulk_preparations ADD CONSTRAINT digital_bulk_workflow_version CHECK (
 (workflow_version=1 AND approval_snapshot_id IS NOT NULL)
 OR (workflow_version=2 AND sla_snapshot_id IS NOT NULL)
);

-- source 0273_bulk_preshrink_scoped_correction 1
-- An explicit correction for the one approved legacy v3 preparation; no historical UPDATE.
CREATE TABLE digital_bulk_preshrink_corrections (
 correction_id uuid PRIMARY KEY,
 production_order_id uuid NOT NULL REFERENCES digital_production_orders(production_order_id),
 preparation_id uuid NOT NULL UNIQUE REFERENCES digital_bulk_preparations(preparation_id),
 instruction_version integer NOT NULL CHECK (instruction_version=3),
 source_id uuid NOT NULL REFERENCES digital_production_sources(source_id),
 source_round integer NOT NULL CHECK (source_round>0),
 sla_snapshot_id uuid NOT NULL REFERENCES digital_sla_order_snapshots(snapshot_id),
 pattern_task_id uuid NOT NULL REFERENCES digital_production_tasks(task_id),
 pattern_fact_id uuid NOT NULL REFERENCES digital_bulk_preparation_facts(fact_id),
 marker_fact_id uuid NOT NULL REFERENCES digital_bulk_preparation_facts(fact_id),
 preshrink_task_id uuid NOT NULL UNIQUE REFERENCES digital_production_tasks(task_id),
 no_preshrink_fact_id uuid NOT NULL UNIQUE REFERENCES digital_bulk_preparation_facts(fact_id),
 cancellation_event_id uuid NOT NULL UNIQUE REFERENCES digital_production_task_events(event_id),
 audit_event_id uuid NOT NULL UNIQUE REFERENCES audit_events(id),
 actor_id uuid NOT NULL REFERENCES app_users(id),
 expected_fingerprint text NOT NULL CHECK (expected_fingerprint ~ '^[a-f0-9]{64}$'),
 reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 1000),
 recorded_at timestamptz NOT NULL,
 FOREIGN KEY(production_order_id,instruction_version) REFERENCES digital_instruction_versions(production_order_id,version),
 CHECK (production_order_id='c05e324b-53b9-4fc0-ba0f-65c27eb0a245'::uuid),
 CHECK (pattern_task_id<>preshrink_task_id AND pattern_fact_id<>marker_fact_id)
);

-- source 0273_bulk_preshrink_scoped_correction 2
CREATE TABLE digital_bulk_preshrink_correction_ranges (
 correction_id uuid NOT NULL REFERENCES digital_bulk_preshrink_corrections(correction_id),
 range_id uuid NOT NULL REFERENCES digital_bulk_work_ranges(range_id),
 kind text NOT NULL CHECK (kind IN ('纸样完成','唛架完成')),
 version integer NOT NULL CHECK (version>0),
 PRIMARY KEY(correction_id,range_id),
 UNIQUE(correction_id,kind,version)
);

-- source 0273_bulk_preshrink_scoped_correction 3
CREATE FUNCTION guard_scoped_bulk_preshrink_correction() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP<>'INSERT' THEN
  RAISE EXCEPTION 'Scoped preshrink correction history is immutable';
 END IF;
 IF TG_TABLE_NAME='digital_bulk_preshrink_correction_ranges' THEN
  IF NOT EXISTS(SELECT 1 FROM digital_bulk_preshrink_corrections c JOIN digital_bulk_work_ranges r ON r.preparation_id=c.preparation_id AND r.task_id=c.pattern_task_id
    WHERE c.correction_id=NEW.correction_id AND r.range_id=NEW.range_id AND r.kind=NEW.kind AND r.version=NEW.version) THEN
   RAISE EXCEPTION 'Correction range does not belong to the frozen preparation';
  END IF;
  RETURN NEW;
 END IF;
 IF NOT EXISTS(SELECT 1 FROM digital_bulk_preparations p
   JOIN digital_instruction_versions v ON v.production_order_id=p.production_order_id AND v.version=p.instruction_version
   JOIN digital_instruction_documents d ON d.production_order_id=p.production_order_id AND d.published_version=p.instruction_version
   JOIN digital_sla_order_snapshots s ON s.snapshot_id=p.sla_snapshot_id AND s.production_order_id=p.production_order_id
   WHERE p.preparation_id=NEW.preparation_id AND p.production_order_id=NEW.production_order_id
    AND p.instruction_version=NEW.instruction_version AND p.source_id=NEW.source_id AND p.source_round=NEW.source_round
    AND v.source_round=NEW.source_round AND p.sla_snapshot_id=NEW.sla_snapshot_id
    AND p.workflow_version=2 AND p.preshrink='需要预缩' AND v.document->>'preshrink'='无需预缩') THEN
  RAISE EXCEPTION 'Correction must reference the approved frozen v3 mismatch';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM digital_production_tasks p JOIN digital_production_task_access a USING(task_id)
   WHERE p.task_id=NEW.pattern_task_id AND p.route_instance_id=NEW.preparation_id AND p.route_version=NEW.instruction_version
    AND a.production_order_id=NEW.production_order_id AND a.task_kind='bulk_pattern' AND p.state='completed')
 OR NOT EXISTS(SELECT 1 FROM digital_production_tasks t JOIN digital_production_task_access a USING(task_id)
   WHERE t.task_id=NEW.preshrink_task_id AND t.route_instance_id=NEW.preparation_id AND t.route_version=NEW.instruction_version
    AND a.production_order_id=NEW.production_order_id AND a.task_kind='warehouse_preshrink' AND t.state='cancelled' AND t.completed_at IS NULL)
 OR EXISTS(SELECT 1 FROM digital_bulk_preparation_facts WHERE preparation_id=NEW.preparation_id AND kind='预缩完成')
 OR EXISTS(SELECT 1 FROM digital_production_task_events WHERE task_id=NEW.preshrink_task_id AND event_kind='completed') THEN
  RAISE EXCEPTION 'Correction cannot replace actual work or cancel another task';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM digital_bulk_preparation_facts WHERE fact_id=NEW.pattern_fact_id AND preparation_id=NEW.preparation_id AND task_id=NEW.pattern_task_id AND kind='纸样完成')
 OR NOT EXISTS(SELECT 1 FROM digital_bulk_preparation_facts WHERE fact_id=NEW.marker_fact_id AND preparation_id=NEW.preparation_id AND task_id=NEW.pattern_task_id AND kind='唛架完成')
 OR NOT EXISTS(SELECT 1 FROM digital_bulk_preparation_facts WHERE fact_id=NEW.no_preshrink_fact_id AND preparation_id=NEW.preparation_id AND task_id IS NULL AND kind='无需预缩' AND actor_id=NEW.actor_id) THEN
  RAISE EXCEPTION 'Correction facts do not match the original preparation';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM digital_production_task_events e JOIN digital_production_event_intents i USING(event_id)
   WHERE e.event_id=NEW.cancellation_event_id AND e.task_id=NEW.preshrink_task_id AND i.task_id=e.task_id
    AND e.event_kind='cancelled' AND i.event_kind=e.event_kind AND e.actor_id=NEW.actor_id
    AND e.resource_kind='order' AND e.resource_id=NEW.production_order_id
    AND e.payload->>'correctionId'=NEW.correction_id::text)
 OR NOT EXISTS(SELECT 1 FROM audit_events a WHERE a.id=NEW.audit_event_id AND a.actor_id=NEW.actor_id
   AND a.action='digital_bulk_preshrink_corrected' AND a.entity_type='digital_bulk_preparation'
   AND a.entity_id=NEW.production_order_id::text AND a.after_state->>'correctionId'=NEW.correction_id::text) THEN
  RAISE EXCEPTION 'Correction cancellation, intent and audit must be one operation';
 END IF;
 RETURN NEW;
END;
$$;

-- source 0273_bulk_preshrink_scoped_correction 4
CREATE TRIGGER digital_bulk_preshrink_correction_guard BEFORE INSERT OR UPDATE OR DELETE ON digital_bulk_preshrink_corrections
 FOR EACH ROW EXECUTE FUNCTION guard_scoped_bulk_preshrink_correction();

-- source 0273_bulk_preshrink_scoped_correction 5
CREATE TRIGGER digital_bulk_preshrink_correction_ranges_guard BEFORE INSERT OR UPDATE OR DELETE ON digital_bulk_preshrink_correction_ranges
 FOR EACH ROW EXECUTE FUNCTION guard_scoped_bulk_preshrink_correction();

-- source 0273_bulk_preshrink_scoped_correction 6
CREATE TRIGGER digital_bulk_preshrink_correction_no_truncate BEFORE TRUNCATE ON digital_bulk_preshrink_corrections
 FOR EACH STATEMENT EXECUTE FUNCTION guard_scoped_bulk_preshrink_correction();

-- source 0273_bulk_preshrink_scoped_correction 7
CREATE TRIGGER digital_bulk_preshrink_correction_ranges_no_truncate BEFORE TRUNCATE ON digital_bulk_preshrink_correction_ranges
 FOR EACH STATEMENT EXECUTE FUNCTION guard_scoped_bulk_preshrink_correction();

-- source 0274_production_analysis_results 1
-- Short-lived derived query results only. Never a quantity ledger or historical report archive.
CREATE TABLE digital_production_analysis_results (
 result_id uuid PRIMARY KEY,
 actor_id uuid NOT NULL REFERENCES app_users(id),
 filters_hash text NOT NULL CHECK (filters_hash ~ '^[0-9a-f]{64}$'),
 permission_hash text NOT NULL CHECK (permission_hash ~ '^[0-9a-f]{64}$'),
 rule_version text NOT NULL,
 watermark text NOT NULL CHECK (watermark ~ '^[0-9a-f]{64}$'),
 payload jsonb NOT NULL CHECK (jsonb_typeof(payload)='object' AND octet_length(payload::text)<=5242880),
 created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 expires_at timestamptz NOT NULL,
 CHECK (expires_at>created_at AND expires_at<=created_at+interval '15 minutes')
);

-- source 0274_production_analysis_results 2
CREATE INDEX digital_analysis_result_expiry ON digital_production_analysis_results(expires_at,result_id);

-- source 0274_production_analysis_results 3
CREATE INDEX digital_analysis_result_actor ON digital_production_analysis_results(actor_id,created_at DESC,result_id);

-- source 0274_production_analysis_results 4
-- Result values cannot be replaced under a retained identifier. Bounded expiry/capacity
-- deletion is allowed by the query service; this table is not an immutable business fact.
CREATE FUNCTION guard_digital_analysis_result_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 RAISE EXCEPTION 'analysis result is immutable; refresh as a complete new result' USING ERRCODE='55000';
END;
$$;

-- source 0274_production_analysis_results 5
CREATE TRIGGER digital_analysis_result_no_update BEFORE UPDATE ON digital_production_analysis_results
 FOR EACH ROW EXECUTE FUNCTION guard_digital_analysis_result_update();

-- source 0275_acceptance_control_sessions 1
CREATE TABLE acceptance_control_sessions (
  token_hash text PRIMARY KEY CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  corp_id text NOT NULL,
  authority_hash text NOT NULL CHECK (authority_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  business_token_hash text UNIQUE CHECK (business_token_hash ~ '^[0-9a-f]{64}$'),
  CHECK (expires_at > created_at),
  CHECK (expires_at <= created_at + interval '720 hours')
);

-- source 0275_acceptance_control_sessions 2
CREATE INDEX acceptance_control_sessions_expiry_idx
  ON acceptance_control_sessions(corp_id, expires_at);

-- source 0276_sla_settings_drafts 1
-- Personal unpublished drafts only. Never alters standards, orders or task clocks.
CREATE TABLE digital_sla_settings_drafts (
 actor_id uuid NOT NULL REFERENCES app_users(id),
 standard_group text NOT NULL CHECK(standard_group IN ('unified','development')),
 revision integer NOT NULL CHECK(revision > 0),
 basis_version integer NOT NULL CHECK(basis_version >= 0),
 values_json jsonb NOT NULL CHECK(jsonb_typeof(values_json) = 'object'),
 basis_values_json jsonb NOT NULL CHECK(jsonb_typeof(basis_values_json) = 'object'),
 reason text NOT NULL CHECK(length(reason) <= 1000),
 state text NOT NULL CHECK(state IN ('saved','discarded','published')),
 published_version integer CHECK(published_version > 0),
 created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(actor_id,standard_group,revision),
 CHECK((state = 'published') = (published_version IS NOT NULL))
);

-- source 0276_sla_settings_drafts 2
CREATE TRIGGER digital_sla_settings_draft_history
BEFORE UPDATE OR DELETE ON digital_sla_settings_drafts
FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0276_sla_settings_drafts 3
CREATE INDEX digital_sla_settings_draft_publication_idx
 ON digital_sla_settings_drafts(actor_id,standard_group,published_version)
 WHERE state = 'published';

-- source 0276_sla_settings_drafts 4
COMMENT ON TABLE digital_sla_settings_drafts IS
 'Actor-owned unpublished drafts and append-only discard/publication receipts; no implicit policy adoption.';

-- source 0277_sla_draft_source_version 1
-- Optional provenance on new personal draft revisions only. Existing published
-- standards, draft history, order snapshots and actual events are not rewritten.
ALTER TABLE digital_sla_settings_drafts
 ADD COLUMN source_version integer REFERENCES digital_sla_configurations(version),
 ADD CONSTRAINT digital_sla_draft_source_group
 CHECK(source_version IS NULL OR standard_group='unified');

-- source 0278_journey_fact_read_model 1
-- Internal derived facts only. No business ledger, user DTO or authorization cache.
-- PERF01 deliberately does not switch any normal GET to these rows.
CREATE TABLE digital_journey_fact_models (
 resource_kind text NOT NULL CHECK (resource_kind IN ('source','order')),
 resource_id uuid NOT NULL,
 source_id uuid REFERENCES digital_production_sources(source_id) ON DELETE CASCADE,
 production_order_id uuid REFERENCES digital_production_orders(production_order_id) ON DELETE CASCADE,
 source_version bigint NOT NULL DEFAULT 1 CHECK (source_version>0),
 applied_source_version bigint CHECK (applied_source_version>0 AND applied_source_version<=source_version),
 calculation_version text,
 source_fingerprint text CHECK (source_fingerprint ~ '^[0-9a-f]{64}$'),
 payload jsonb CHECK (jsonb_typeof(payload)='object' AND payload->>'schemaVersion'='1' AND octet_length(payload::text)<=2097152),
 clock_scenario_id uuid,
 clock_revision bigint NOT NULL DEFAULT 0 CHECK (clock_revision>=0),
 observed_at timestamptz,
 built_at timestamptz,
 PRIMARY KEY(resource_kind,resource_id),
 CHECK ((resource_kind='order' AND production_order_id IS NOT NULL AND production_order_id=resource_id) OR
        (resource_kind='source' AND source_id IS NOT NULL AND source_id=resource_id AND production_order_id IS NULL)),
 CHECK ((clock_scenario_id IS NULL AND clock_revision=0) OR (clock_scenario_id IS NOT NULL AND clock_revision>0)),
 CHECK ((applied_source_version IS NULL AND payload IS NULL AND calculation_version IS NULL AND source_fingerprint IS NULL AND built_at IS NULL AND observed_at IS NULL) OR
        (applied_source_version IS NOT NULL AND payload IS NOT NULL AND calculation_version IS NOT NULL AND source_fingerprint IS NOT NULL AND built_at IS NOT NULL AND observed_at IS NOT NULL))
);

-- source 0278_journey_fact_read_model 2
COMMENT ON TABLE digital_journey_fact_models IS 'Rebuildable single-mother facts. Live reader authorization and current-time evaluation are always separate.';

-- source 0279_journey_fact_incremental_updates 1
-- PERF02: append-only per-transaction invalidations. Native writers never lock
-- a shared model/worker row. Rollback also rolls back this registration.
CREATE TABLE digital_journey_fact_changes (
 resource_kind text NOT NULL CHECK(resource_kind IN ('source','order')),
 resource_id uuid NOT NULL,
 transaction_id bigint NOT NULL DEFAULT txid_current(),
 reason text NOT NULL DEFAULT 'native' CHECK(reason IN ('native','backfill')),
 registered_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(resource_kind,resource_id,transaction_id)
);

-- source 0279_journey_fact_incremental_updates 2
CREATE TABLE digital_journey_fact_retries (
 resource_kind text NOT NULL CHECK(resource_kind IN ('source','order')),
 resource_id uuid NOT NULL,
 attempts integer NOT NULL CHECK(attempts>0),
 retry_after timestamptz NOT NULL,
 error_code text NOT NULL CHECK(error_code IN ('BUILD_FAILED','CLOCK_CHANGED','TIMEOUT')),
 PRIMARY KEY(resource_kind,resource_id)
);

-- source 0279_journey_fact_incremental_updates 3
CREATE INDEX digital_journey_fact_changes_registered ON digital_journey_fact_changes(registered_at,resource_kind,resource_id);

-- source 0279_journey_fact_incremental_updates 4
-- Reverse lookups used by precise invalidation; original primary keys cover
-- all forward ownership paths. No broad JSON/whole-order cache scan on a write.
CREATE INDEX journey_fact_task_predecessor ON digital_production_task_dependencies(predecessor_id,task_id);

-- source 0279_journey_fact_incremental_updates 5
CREATE INDEX journey_fact_task_assignee ON digital_production_task_access(assignee_id,task_id) WHERE assignee_id IS NOT NULL;

-- source 0279_journey_fact_incremental_updates 6
CREATE INDEX journey_fact_inherited_attachment ON digital_development_inherited_files(attachment_id,source_id);

-- source 0279_journey_fact_incremental_updates 7
-- Generic audit/todo IDs are text (for example owner-policy key0915), not
-- necessarily UUIDs. Validation lives inside this function: a WHERE predicate
-- alone cannot protect a cast that PostgreSQL may fold while planning.
CREATE FUNCTION digital_journey_uuid(value text) RETURNS uuid LANGUAGE plpgsql IMMUTABLE STRICT AS $fn$
BEGIN
 IF value ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN
  RETURN value::uuid;
 END IF;
 RETURN NULL;
END;
$fn$;

-- source 0279_journey_fact_incremental_updates 8
-- Only native ID relationships; no names, style-number guesses, role snapshots
-- or user-authorized DTOs. UNION deduplicates the bounded native relationship graph.
CREATE FUNCTION digital_journey_affected(kind text, id uuid)
RETURNS TABLE(resource_kind text,resource_id uuid) LANGUAGE sql STABLE AS $fn$
 WITH RECURSIVE related(kind,id) AS (
  SELECT kind,id FROM (SELECT $1 AS kind,$2 AS id) input
  UNION
  SELECT next.kind,next.id FROM related r CROSS JOIN LATERAL (
   SELECT 'order'::text kind,o.production_order_id id FROM digital_production_orders o WHERE r.kind='source' AND o.source_id=r.id
   UNION ALL SELECT 'task',d.task_id FROM digital_production_task_dependencies d WHERE r.kind='task' AND d.predecessor_id=r.id
   UNION ALL SELECT 'source',a.source_id FROM digital_production_task_access a WHERE r.kind='task' AND a.task_id=r.id AND a.source_id IS NOT NULL
   UNION ALL SELECT 'order',a.production_order_id FROM digital_production_task_access a WHERE r.kind='task' AND a.task_id=r.id AND a.production_order_id IS NOT NULL
   -- Reuse the original (module,child_id) primary key, rather than scanning
   -- every child link by its nullable typed foreign-key columns for each write.
   UNION ALL SELECT 'order',l.production_order_id FROM digital_production_child_links l
    WHERE l.child_id=r.id AND l.module=CASE r.kind WHEN 'sourcing' THEN 'sourcing' WHEN 'production' THEN 'production'
     WHEN 'cutting' THEN 'cutting' WHEN 'receipt' THEN 'receiving' WHEN 'rework' THEN 'rework' WHEN 'pattern' THEN 'pattern_room' END
   UNION ALL SELECT 'sourcing',p.sourcing_case_id FROM sourcing_production_orders p WHERE r.kind='production' AND p.production_order_id=r.id
   UNION ALL SELECT 'sourcing',c.sourcing_case_id FROM cutting_orders c WHERE r.kind='cutting' AND c.cutting_order_id=r.id
   UNION ALL SELECT 'cutting',b.cutting_order_id FROM receiving_batches b WHERE r.kind='batch' AND b.receiving_batch_id=r.id AND b.cutting_order_id IS NOT NULL
   UNION ALL SELECT 'order',l.production_order_id FROM receiving_receipts p JOIN digital_production_child_links l ON l.module='receiving' AND l.child_id=p.receipt_id WHERE r.kind='batch' AND p.receiving_batch_id=r.id
   UNION ALL SELECT 'batch',p.receiving_batch_id FROM receiving_receipts p WHERE r.kind='receipt' AND p.receipt_id=r.id AND p.receiving_batch_id IS NOT NULL
   UNION ALL SELECT 'cutting',p.cutting_order_id FROM receiving_receipts p WHERE r.kind='receipt' AND p.receipt_id=r.id AND p.cutting_order_id IS NOT NULL
   UNION ALL SELECT 'batch',w.source_receiving_batch_id FROM rework_orders w WHERE r.kind='rework' AND w.rework_order_id=r.id AND w.source_receiving_batch_id IS NOT NULL
   UNION ALL SELECT 'source',p.source_id FROM digital_development_pattern_links p WHERE r.kind='pattern' AND p.order_id=r.id
  ) next WHERE next.id IS NOT NULL
 ) SELECT r.kind,r.id FROM related r WHERE
 (r.kind='order' AND EXISTS(SELECT 1 FROM digital_production_orders o WHERE o.production_order_id=r.id)) OR
 (r.kind='source' AND EXISTS(SELECT 1 FROM digital_production_sources s WHERE s.source_id=r.id));
$fn$;

-- source 0279_journey_fact_incremental_updates 9
CREATE FUNCTION digital_journey_register_change() RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE item jsonb; native record; affected record;
BEGIN
 IF TG_OP='UPDATE' AND OLD IS NOT DISTINCT FROM NEW THEN RETURN NEW; END IF;
 -- Only eligibility affects shared blocker facts. Login heartbeat, names and
 -- audit metadata must not schedule every order assigned to the same person.
 IF TG_OP='UPDATE' AND (
  (TG_TABLE_NAME='app_users' AND ROW(to_jsonb(OLD)->'enabled',to_jsonb(OLD)->'manual_access_disabled') IS NOT DISTINCT FROM ROW(to_jsonb(NEW)->'enabled',to_jsonb(NEW)->'manual_access_disabled')) OR
  (TG_TABLE_NAME='identity_mappings' AND ROW(to_jsonb(OLD)->'user_id',to_jsonb(OLD)->'active',to_jsonb(OLD)->'employed') IS NOT DISTINCT FROM ROW(to_jsonb(NEW)->'user_id',to_jsonb(NEW)->'active',to_jsonb(NEW)->'employed')) OR
  (TG_TABLE_NAME='user_role_assignments' AND ROW(to_jsonb(OLD)->'user_id',to_jsonb(OLD)->'role_code',to_jsonb(OLD)->'revoked_at') IS NOT DISTINCT FROM ROW(to_jsonb(NEW)->'user_id',to_jsonb(NEW)->'role_code',to_jsonb(NEW)->'revoked_at'))
 ) THEN RETURN NEW; END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(CASE TG_OP
  WHEN 'INSERT' THEN jsonb_build_array(to_jsonb(NEW))
  WHEN 'DELETE' THEN jsonb_build_array(to_jsonb(OLD))
  ELSE jsonb_build_array(to_jsonb(OLD),to_jsonb(NEW)) END)
 LOOP
  IF TG_TABLE_NAME IN ('digital_production_sources','digital_production_orders') THEN
   INSERT INTO digital_journey_fact_changes(resource_kind,resource_id)
    VALUES(CASE TG_TABLE_NAME WHEN 'digital_production_sources' THEN 'source' ELSE 'order' END,
     (item->>CASE TG_TABLE_NAME WHEN 'digital_production_sources' THEN 'source_id' ELSE 'production_order_id' END)::uuid)
    ON CONFLICT DO NOTHING;
  END IF;
  FOR native IN EXECUTE TG_ARGV[0] USING item LOOP
   FOR affected IN SELECT * FROM digital_journey_affected(native.kind,native.id) LOOP
    INSERT INTO digital_journey_fact_changes(resource_kind,resource_id)
     VALUES(affected.resource_kind,affected.resource_id) ON CONFLICT DO NOTHING;
   END LOOP;
  END LOOP;
 END LOOP;
 IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END;
$fn$;

-- source 0279_journey_fact_incremental_updates 10
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON cutting_orders
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''cutting''::text kind,($1->>''cutting_order_id'')::uuid id UNION SELECT ''sourcing''::text kind,($1->>''sourcing_case_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 11
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON cutting_record_corrections
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''cutting''::text kind,r2.cutting_order_id id FROM jsonb_populate_record(NULL::cutting_record_corrections,$1) r0 JOIN cutting_records r1 ON r0.cutting_record_id=r1.cutting_record_id JOIN cutting_orders r2 ON r1.cutting_order_id=r2.cutting_order_id');

-- source 0279_journey_fact_incremental_updates 12
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON cutting_records
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''cutting''::text kind,($1->>''cutting_order_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 13
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_budget_documents
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''order''::text kind,($1->>''production_order_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 14
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_budget_versions
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''order''::text kind,($1->>''production_order_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 15
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_bulk_cutting_completions
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''order''::text kind,($1->>''production_order_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 16
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_bulk_dispatch
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''order''::text kind,($1->>''production_order_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 17
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_bulk_preparation_facts
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''task''::text kind,r1.task_id id FROM jsonb_populate_record(NULL::digital_bulk_preparation_facts,$1) r0 JOIN digital_production_tasks r1 ON r0.task_id=r1.task_id');

-- source 0279_journey_fact_incremental_updates 18
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_bulk_preparations
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''order''::text kind,($1->>''production_order_id'')::uuid id UNION SELECT ''source''::text kind,($1->>''source_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 19
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_bulk_preshrink_correction_ranges
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''order''::text kind,r2.production_order_id id FROM jsonb_populate_record(NULL::digital_bulk_preshrink_correction_ranges,$1) r0 JOIN digital_bulk_preshrink_corrections r1 ON r0.correction_id=r1.correction_id JOIN digital_production_orders r2 ON r1.production_order_id=r2.production_order_id');

-- source 0279_journey_fact_incremental_updates 20
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_bulk_preshrink_corrections
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''order''::text kind,($1->>''production_order_id'')::uuid id UNION SELECT ''source''::text kind,($1->>''source_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 21
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_bulk_work_ranges
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''task''::text kind,r1.task_id id FROM jsonb_populate_record(NULL::digital_bulk_work_ranges,$1) r0 JOIN digital_production_tasks r1 ON r0.task_id=r1.task_id');

-- source 0279_journey_fact_incremental_updates 22
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_commercial_order_rules
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''order''::text kind,($1->>''production_order_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 23
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_development_amendments
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''source''::text kind,($1->>''source_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 24
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_development_artifact_heads
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''source''::text kind,($1->>''source_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 25
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_development_artifact_inheritances
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''source''::text kind,($1->>''source_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 26
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_development_artifact_versions
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''source''::text kind,($1->>''source_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 27
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_development_cycle_rounds
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''source''::text kind,($1->>''source_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 28
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_development_dispatch
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''source''::text kind,($1->>''source_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 29
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_development_documents
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''source''::text kind,($1->>''source_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 30
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_development_execution_facts
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''source''::text kind,($1->>''source_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 31
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_development_external_intervals
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''source''::text kind,($1->>''source_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 32
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_development_external_pattern_receipts
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''source''::text kind,r2.source_id id FROM jsonb_populate_record(NULL::digital_development_external_pattern_receipts,$1) r0 JOIN digital_development_external_patterns r1 ON r0.request_id=r1.request_id JOIN digital_production_sources r2 ON r1.source_id=r2.source_id');

-- source 0279_journey_fact_incremental_updates 33
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_development_external_patterns
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''source''::text kind,($1->>''source_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 34
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_development_final_comments
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''source''::text kind,($1->>''source_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 35
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_development_inherited_files
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''source''::text kind,($1->>''source_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 36
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_development_material_events
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''source''::text kind,($1->>''source_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 37
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_development_material_verifications
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''source''::text kind,($1->>''source_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 38
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_development_patch_decisions
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''source''::text kind,r2.source_id id FROM jsonb_populate_record(NULL::digital_development_patch_decisions,$1) r0 JOIN digital_development_patch_issues r1 ON r0.issue_id=r1.issue_id JOIN digital_production_sources r2 ON r1.source_id=r2.source_id');

-- source 0279_journey_fact_incremental_updates 39
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_development_patch_issues
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''source''::text kind,($1->>''source_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 40
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_development_patch_native_rounds
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''pattern''::text kind,r2.order_id id FROM jsonb_populate_record(NULL::digital_development_patch_native_rounds,$1) r0 JOIN pattern_room_rounds r1 ON r0.native_round_id=r1.round_id JOIN pattern_room_orders r2 ON r1.order_id=r2.order_id');

-- source 0279_journey_fact_incremental_updates 41
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_development_patch_tasks
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''task''::text kind,r1.task_id id FROM jsonb_populate_record(NULL::digital_development_patch_tasks,$1) r0 JOIN digital_production_tasks r1 ON r0.task_id=r1.task_id');

-- source 0279_journey_fact_incremental_updates 42
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_development_pattern_links
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''source''::text kind,($1->>''source_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 43
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_development_preparation_basis
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''source''::text kind,($1->>''source_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 44
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_development_revision_sources
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''source''::text kind,($1->>''source_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 45
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_development_round_arrangements
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''source''::text kind,($1->>''source_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 46
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_development_rounds
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''source''::text kind,($1->>''source_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 47
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_development_route_facts
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''source''::text kind,($1->>''source_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 48
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_development_size_review_requests
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''source''::text kind,($1->>''source_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 49
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_development_size_review_results
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''task''::text kind,r2.task_id id FROM jsonb_populate_record(NULL::digital_development_size_review_results,$1) r0 JOIN digital_development_artifact_versions r1 ON r0.artifact_set_id=r1.artifact_set_id AND r0.artifact_version=r1.version JOIN digital_production_tasks r2 ON r1.task_id=r2.task_id');

-- source 0279_journey_fact_incremental_updates 50
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_development_sla_plans
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''source''::text kind,($1->>''source_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 51
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_development_technical_enrollments
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''source''::text kind,($1->>''source_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 52
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_development_technical_material_decisions
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''source''::text kind,($1->>''source_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 53
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_development_urgent_events
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''source''::text kind,($1->>''source_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 54
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_factory_facts
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''order''::text kind,r2.production_order_id id FROM jsonb_populate_record(NULL::digital_factory_facts,$1) r0 JOIN digital_factory_routes r1 ON r0.preparation_id=r1.preparation_id JOIN digital_production_orders r2 ON r1.production_order_id=r2.production_order_id');

-- source 0279_journey_fact_incremental_updates 55
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_factory_qc
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''order''::text kind,r2.production_order_id id FROM jsonb_populate_record(NULL::digital_factory_qc,$1) r0 JOIN digital_factory_routes r1 ON r0.preparation_id=r1.preparation_id JOIN digital_production_orders r2 ON r1.production_order_id=r2.production_order_id');

-- source 0279_journey_fact_incremental_updates 56
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_factory_routes
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''order''::text kind,($1->>''production_order_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 57
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_factory_task_retirements
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''task''::text kind,r1.task_id id FROM jsonb_populate_record(NULL::digital_factory_task_retirements,$1) r0 JOIN digital_production_tasks r1 ON r0.task_id=r1.task_id');

-- source 0279_journey_fact_incremental_updates 58
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_instruction_date_decisions
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''order''::text kind,r2.production_order_id id FROM jsonb_populate_record(NULL::digital_instruction_date_decisions,$1) r0 JOIN digital_instruction_date_requests r1 ON r0.request_id=r1.request_id JOIN digital_production_orders r2 ON r1.production_order_id=r2.production_order_id');

-- source 0279_journey_fact_incremental_updates 59
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_instruction_date_requests
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''order''::text kind,($1->>''production_order_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 60
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_instruction_deliveries
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''order''::text kind,($1->>''production_order_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 61
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_instruction_documents
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''order''::text kind,($1->>''production_order_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 62
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_instruction_preparation_bases
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''order''::text kind,($1->>''production_order_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 63
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_instruction_versions
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''order''::text kind,($1->>''production_order_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 64
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_order_closures
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''order''::text kind,($1->>''production_order_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 65
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_po_customer_decisions
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''order''::text kind,r2.production_order_id id FROM jsonb_populate_record(NULL::digital_po_customer_decisions,$1) r0 JOIN digital_po_customer_requests r1 ON r0.request_id=r1.request_id JOIN digital_production_orders r2 ON r1.production_order_id=r2.production_order_id');

-- source 0279_journey_fact_incremental_updates 66
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_po_customer_request_lines
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''order''::text kind,($1->>''production_order_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 67
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_po_customer_requests
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''order''::text kind,($1->>''production_order_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 68
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_po_date_changes
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''order''::text kind,($1->>''production_order_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 69
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_preparation_adoption_acknowledgements
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''order''::text kind,($1->>''production_order_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 70
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_preparation_instruction_events
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''order''::text kind,($1->>''production_order_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 71
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_preparation_windows
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''order''::text kind,($1->>''production_order_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 72
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_production_child_lines
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''order''::text kind,($1->>''production_order_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 73
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_production_child_links
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''order''::text kind,($1->>''production_order_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 74
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_production_deadline_revisions
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''task''::text kind,r1.task_id id FROM jsonb_populate_record(NULL::digital_production_deadline_revisions,$1) r0 JOIN digital_production_tasks r1 ON r0.task_id=r1.task_id');

-- source 0279_journey_fact_incremental_updates 75
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_production_delegations
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''order''::text kind,($1->>''production_order_id'')::uuid id UNION SELECT ''source''::text kind,($1->>''source_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 76
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_production_delivery_decisions
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''order''::text kind,r2.production_order_id id FROM jsonb_populate_record(NULL::digital_production_delivery_decisions,$1) r0 JOIN digital_production_delivery_requests r1 ON r0.request_id=r1.request_id JOIN digital_production_orders r2 ON r1.production_order_id=r2.production_order_id');

-- source 0279_journey_fact_incremental_updates 77
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_production_delivery_requests
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''order''::text kind,($1->>''production_order_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 78
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_production_orders
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''order''::text kind,($1->>''production_order_id'')::uuid id UNION SELECT ''source''::text kind,($1->>''source_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 79
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_production_po_lines
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''order''::text kind,($1->>''production_order_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 80
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_production_po_sizes
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''order''::text kind,r2.production_order_id id FROM jsonb_populate_record(NULL::digital_production_po_sizes,$1) r0 JOIN digital_production_po_lines r1 ON r0.line_id=r1.line_id JOIN digital_production_orders r2 ON r1.production_order_id=r2.production_order_id');

-- source 0279_journey_fact_incremental_updates 81
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_production_resource_lifecycle
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT $1->>''resource_kind'' AS kind,($1->>''resource_id'')::uuid id UNION SELECT ''source''::text kind,($1->>''source_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 82
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_production_sources
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''source''::text kind,($1->>''source_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 83
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_production_task_access
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''order''::text kind,($1->>''production_order_id'')::uuid id UNION SELECT ''source''::text kind,($1->>''source_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 84
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_production_task_conditions
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''task''::text kind,r1.task_id id FROM jsonb_populate_record(NULL::digital_production_task_conditions,$1) r0 JOIN digital_production_tasks r1 ON r0.task_id=r1.task_id');

-- source 0279_journey_fact_incremental_updates 85
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_production_task_dependencies
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''task''::text kind,r1.task_id id FROM jsonb_populate_record(NULL::digital_production_task_dependencies,$1) r0 JOIN digital_production_tasks r1 ON r0.task_id=r1.task_id');

-- source 0279_journey_fact_incremental_updates 86
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_production_task_events
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT $1->>''resource_kind'' AS kind,($1->>''resource_id'')::uuid id UNION SELECT ''task''::text kind,r1.task_id id FROM jsonb_populate_record(NULL::digital_production_task_events,$1) r0 JOIN digital_production_tasks r1 ON r0.task_id=r1.task_id');

-- source 0279_journey_fact_incremental_updates 87
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_production_tasks
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''task''::text kind,($1->>''task_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 88
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_qc_progress_records
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''order''::text kind,r2.production_order_id id FROM jsonb_populate_record(NULL::digital_qc_progress_records,$1) r0 JOIN digital_qc_tracking_starts r1 ON r0.tracking_id=r1.tracking_id JOIN digital_production_orders r2 ON r1.production_order_id=r2.production_order_id');

-- source 0279_journey_fact_incremental_updates 89
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_qc_progress_uploads
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''order''::text kind,($1->>''production_order_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 90
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_qc_supervision_settings
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''order''::text kind,($1->>''production_order_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 91
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_qc_tracking_starts
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''order''::text kind,($1->>''production_order_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 92
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_quotation_documents
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''order''::text kind,($1->>''production_order_id'')::uuid id UNION SELECT ''source''::text kind,($1->>''source_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 93
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_quotation_versions
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''order''::text kind,r2.production_order_id id FROM jsonb_populate_record(NULL::digital_quotation_versions,$1) r0 JOIN digital_quotation_documents r1 ON r0.quote_id=r1.quote_id JOIN digital_production_orders r2 ON r1.production_order_id=r2.production_order_id');

-- source 0279_journey_fact_incremental_updates 94
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_series_context_changes
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''order''::text kind,($1->>''production_order_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 95
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_series_plans
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''order''::text kind,($1->>''production_order_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 96
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_series_request_decisions
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''order''::text kind,r2.production_order_id id FROM jsonb_populate_record(NULL::digital_series_request_decisions,$1) r0 JOIN digital_series_plans r1 ON r0.plan_id=r1.plan_id JOIN production_order_roots r2 ON r1.production_order_id=r2.production_order_id');

-- source 0279_journey_fact_incremental_updates 97
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_series_requests
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''order''::text kind,($1->>''production_order_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 98
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_series_source_events
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''order''::text kind,($1->>''production_order_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 99
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_short_lead_consumptions
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''order''::text kind,($1->>''production_order_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 100
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_short_lead_decisions
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''source''::text kind,r2.source_id id FROM jsonb_populate_record(NULL::digital_short_lead_decisions,$1) r0 JOIN digital_short_lead_requests r1 ON r0.request_id=r1.request_id JOIN digital_production_sources r2 ON r1.source_id=r2.source_id');

-- source 0279_journey_fact_incremental_updates 101
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_short_lead_requests
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''source''::text kind,($1->>''source_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 102
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_sla_node_facts
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''order''::text kind,($1->>''production_order_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 103
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_sla_order_snapshots
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''order''::text kind,($1->>''production_order_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 104
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_sla_plans
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''order''::text kind,($1->>''production_order_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 105
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON pattern_room_node_times
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''pattern''::text kind,r2.order_id id FROM jsonb_populate_record(NULL::pattern_room_node_times,$1) r0 JOIN pattern_room_rounds r1 ON r0.round_id=r1.round_id JOIN pattern_room_orders r2 ON r1.order_id=r2.order_id');

-- source 0279_journey_fact_incremental_updates 106
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON pattern_room_orders
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''pattern''::text kind,($1->>''order_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 107
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON pattern_room_rounds
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''pattern''::text kind,($1->>''order_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 108
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON pattern_room_segments
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''pattern''::text kind,r2.order_id id FROM jsonb_populate_record(NULL::pattern_room_segments,$1) r0 JOIN pattern_room_rounds r1 ON r0.round_id=r1.round_id JOIN pattern_room_orders r2 ON r1.order_id=r2.order_id');

-- source 0279_journey_fact_incremental_updates 109
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON pattern_room_wage_items
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''pattern''::text kind,($1->>''order_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 110
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON production_order_node_clocks
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''order''::text kind,r1.production_order_id id FROM jsonb_populate_record(NULL::production_order_node_clocks,$1) r0 JOIN production_order_roots r1 ON r0.production_order_id=r1.production_order_id');

-- source 0279_journey_fact_incremental_updates 111
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON production_order_roots
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''order''::text kind,($1->>''production_order_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 112
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON receiving_batches
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''batch''::text kind,($1->>''receiving_batch_id'')::uuid id UNION SELECT ''cutting''::text kind,($1->>''cutting_order_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 113
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON receiving_difference_resolutions
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''batch''::text kind,($1->>''receiving_batch_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 114
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON receiving_packing_revisions
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''batch''::text kind,($1->>''receiving_batch_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 115
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON receiving_receipt_corrections
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''batch''::text kind,($1->>''receiving_batch_id'')::uuid id UNION SELECT ''receipt''::text kind,($1->>''receipt_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 116
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON receiving_receipts
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''batch''::text kind,($1->>''receiving_batch_id'')::uuid id UNION SELECT ''cutting''::text kind,($1->>''cutting_order_id'')::uuid id UNION SELECT ''receipt''::text kind,($1->>''receipt_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 117
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON rework_custom_process_promotions
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''rework''::text kind,r3.rework_order_id id FROM jsonb_populate_record(NULL::rework_custom_process_promotions,$1) r0 JOIN rework_process_configuration_items r1 ON r0.configuration_item_id=r1.configuration_item_id JOIN rework_process_configurations r2 ON r1.configuration_id=r2.configuration_id JOIN rework_orders r3 ON r2.rework_order_id=r3.rework_order_id');

-- source 0279_journey_fact_incremental_updates 118
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON rework_external_business_signoffs
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''rework''::text kind,r2.rework_order_id id FROM jsonb_populate_record(NULL::rework_external_business_signoffs,$1) r0 JOIN rework_external_responsibility_cases r1 ON r0.case_id=r1.case_id JOIN rework_orders r2 ON r1.rework_order_id=r2.rework_order_id');

-- source 0279_journey_fact_incremental_updates 119
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON rework_ie_precount_entries
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''rework''::text kind,($1->>''rework_order_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 120
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON rework_order_reviews
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''rework''::text kind,($1->>''rework_order_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 121
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON rework_orders
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''batch''::text kind,($1->>''source_receiving_batch_id'')::uuid id UNION SELECT ''rework''::text kind,($1->>''rework_order_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 122
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON rework_own_factory_approval_decisions
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''rework''::text kind,r2.rework_order_id id FROM jsonb_populate_record(NULL::rework_own_factory_approval_decisions,$1) r0 JOIN rework_own_factory_approvals r1 ON r0.approval_id=r1.approval_id JOIN rework_orders r2 ON r1.rework_order_id=r2.rework_order_id');

-- source 0279_journey_fact_incremental_updates 123
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON rework_own_tail_responsibility_corrections
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''rework''::text kind,($1->>''rework_order_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 124
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON rework_process_configuration_items
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''rework''::text kind,r2.rework_order_id id FROM jsonb_populate_record(NULL::rework_process_configuration_items,$1) r0 JOIN rework_process_configurations r1 ON r0.configuration_id=r1.configuration_id JOIN rework_orders r2 ON r1.rework_order_id=r2.rework_order_id');

-- source 0279_journey_fact_incremental_updates 125
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON rework_process_configurations
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''rework''::text kind,($1->>''rework_order_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 126
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON rework_process_quantity_adjustments
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''rework''::text kind,($1->>''rework_order_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 127
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON rework_process_worker_plan_members
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''rework''::text kind,r2.rework_order_id id FROM jsonb_populate_record(NULL::rework_process_worker_plan_members,$1) r0 JOIN rework_process_worker_plans r1 ON r0.plan_id=r1.plan_id JOIN rework_orders r2 ON r1.rework_order_id=r2.rework_order_id');

-- source 0279_journey_fact_incremental_updates 128
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON rework_process_worker_plans
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''rework''::text kind,($1->>''rework_order_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 129
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON rework_responsibility_amount_lines
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''rework''::text kind,r2.rework_order_id id FROM jsonb_populate_record(NULL::rework_responsibility_amount_lines,$1) r0 JOIN rework_work_reports r1 ON r0.work_report_id=r1.work_report_id JOIN rework_orders r2 ON r1.rework_order_id=r2.rework_order_id');

-- source 0279_journey_fact_incremental_updates 130
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON rework_responsibility_business_corrections
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''rework''::text kind,($1->>''rework_order_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 131
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON rework_responsibility_determinations
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''rework''::text kind,($1->>''rework_order_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 132
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON rework_responsibility_handler_events
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''rework''::text kind,($1->>''rework_order_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 133
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON rework_responsibility_high_multiplier_confirmations
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''rework''::text kind,r2.rework_order_id id FROM jsonb_populate_record(NULL::rework_responsibility_high_multiplier_confirmations,$1) r0 JOIN rework_responsibility_determinations r1 ON r0.determination_id=r1.determination_id JOIN rework_orders r2 ON r1.rework_order_id=r2.rework_order_id');

-- source 0279_journey_fact_incremental_updates 134
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON rework_responsibility_owner_multiplier_adjustments
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''rework''::text kind,r2.rework_order_id id FROM jsonb_populate_record(NULL::rework_responsibility_owner_multiplier_adjustments,$1) r0 JOIN rework_responsibility_determinations r1 ON r0.determination_id=r1.determination_id JOIN rework_orders r2 ON r1.rework_order_id=r2.rework_order_id');

-- source 0279_journey_fact_incremental_updates 135
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON rework_responsibility_owner_signatures
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''rework''::text kind,($1->>''rework_order_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 136
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON rework_responsibility_rounding_adjustments
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''rework''::text kind,r3.rework_order_id id FROM jsonb_populate_record(NULL::rework_responsibility_rounding_adjustments,$1) r0 JOIN rework_responsibility_processes r1 ON r0.determination_id=r1.determination_id AND r0.configuration_item_id=r1.configuration_item_id JOIN rework_responsibility_determinations r2 ON r1.determination_id=r2.determination_id JOIN rework_orders r3 ON r2.rework_order_id=r3.rework_order_id');

-- source 0279_journey_fact_incremental_updates 137
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON rework_tail_completion_confirmations
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''rework''::text kind,($1->>''rework_order_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 138
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON rework_tail_completion_quantities
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''rework''::text kind,r2.rework_order_id id FROM jsonb_populate_record(NULL::rework_tail_completion_quantities,$1) r0 JOIN rework_tail_completion_confirmations r1 ON r0.confirmation_id=r1.confirmation_id JOIN rework_orders r2 ON r1.rework_order_id=r2.rework_order_id');

-- source 0279_journey_fact_incremental_updates 139
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON rework_tail_completion_reviews
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''rework''::text kind,r2.rework_order_id id FROM jsonb_populate_record(NULL::rework_tail_completion_reviews,$1) r0 JOIN rework_tail_completion_confirmations r1 ON r0.confirmation_id=r1.confirmation_id JOIN rework_orders r2 ON r1.rework_order_id=r2.rework_order_id');

-- source 0279_journey_fact_incremental_updates 140
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON rework_tail_defective_quantity_entries
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''rework''::text kind,($1->>''rework_order_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 141
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON rework_tail_inspection_assignments
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''rework''::text kind,($1->>''rework_order_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 142
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON rework_tail_inspection_report_items
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''rework''::text kind,r2.rework_order_id id FROM jsonb_populate_record(NULL::rework_tail_inspection_report_items,$1) r0 JOIN rework_tail_inspection_reports r1 ON r0.tail_inspection_report_id=r1.tail_inspection_report_id JOIN rework_orders r2 ON r1.rework_order_id=r2.rework_order_id');

-- source 0279_journey_fact_incremental_updates 143
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON rework_tail_inspection_reports
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''rework''::text kind,($1->>''rework_order_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 144
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON rework_wage_items
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''rework''::text kind,($1->>''rework_order_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 145
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON rework_work_report_member_shares
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''rework''::text kind,r2.rework_order_id id FROM jsonb_populate_record(NULL::rework_work_report_member_shares,$1) r0 JOIN rework_work_reports r1 ON r0.work_report_id=r1.work_report_id JOIN rework_orders r2 ON r1.rework_order_id=r2.rework_order_id');

-- source 0279_journey_fact_incremental_updates 146
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON rework_work_report_quantity_revisions
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''rework''::text kind,($1->>''rework_order_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 147
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON rework_work_report_rejections
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''rework''::text kind,($1->>''rework_order_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 148
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON rework_work_reports
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''rework''::text kind,($1->>''rework_order_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 149
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON rework_work_task_members
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''rework''::text kind,r2.rework_order_id id FROM jsonb_populate_record(NULL::rework_work_task_members,$1) r0 JOIN rework_work_tasks r1 ON r0.work_task_id=r1.work_task_id JOIN rework_orders r2 ON r1.rework_order_id=r2.rework_order_id');

-- source 0279_journey_fact_incremental_updates 150
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON rework_work_tasks
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''rework''::text kind,($1->>''rework_order_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 151
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON sourcing_approval_snapshot_lines
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''sourcing''::text kind,r2.sourcing_case_id id FROM jsonb_populate_record(NULL::sourcing_approval_snapshot_lines,$1) r0 JOIN sourcing_approval_snapshots r1 ON r0.sourcing_approval_snapshot_id=r1.sourcing_approval_snapshot_id JOIN sourcing_cases r2 ON r1.sourcing_case_id=r2.sourcing_case_id');

-- source 0279_journey_fact_incremental_updates 152
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON sourcing_approval_snapshots
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''sourcing''::text kind,($1->>''sourcing_case_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 153
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON sourcing_budget_price_corrections
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''sourcing''::text kind,($1->>''sourcing_case_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 154
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON sourcing_case_corrections
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''sourcing''::text kind,($1->>''sourcing_case_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 155
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON sourcing_case_lines
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''sourcing''::text kind,($1->>''sourcing_case_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 156
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON sourcing_case_transitions
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''sourcing''::text kind,($1->>''sourcing_case_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 157
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON sourcing_cases
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''sourcing''::text kind,($1->>''sourcing_case_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 158
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON sourcing_contract_business_ready_facts
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''sourcing''::text kind,($1->>''sourcing_case_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 159
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON sourcing_contract_documents
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''sourcing''::text kind,($1->>''sourcing_case_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 160
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON sourcing_contract_executions
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''sourcing''::text kind,($1->>''sourcing_case_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 161
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON sourcing_contract_return_business_facts
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''sourcing''::text kind,($1->>''sourcing_case_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 162
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON sourcing_contract_return_cycles
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''sourcing''::text kind,($1->>''sourcing_case_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 163
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON sourcing_contract_return_submissions
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''sourcing''::text kind,($1->>''sourcing_case_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 164
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON sourcing_decision_lines
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''sourcing''::text kind,($1->>''sourcing_case_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 165
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON sourcing_decisions
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''sourcing''::text kind,($1->>''sourcing_case_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 166
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON sourcing_factory_change_decisions
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''sourcing''::text kind,r2.sourcing_case_id id FROM jsonb_populate_record(NULL::sourcing_factory_change_decisions,$1) r0 JOIN sourcing_factory_change_requests r1 ON r0.factory_change_request_id=r1.factory_change_request_id JOIN sourcing_cases r2 ON r1.sourcing_case_id=r2.sourcing_case_id');

-- source 0279_journey_fact_incremental_updates 167
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON sourcing_factory_change_requests
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''sourcing''::text kind,($1->>''sourcing_case_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 168
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON sourcing_ie_quote_lines
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''sourcing''::text kind,($1->>''sourcing_case_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 169
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON sourcing_ie_quotes
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''sourcing''::text kind,($1->>''sourcing_case_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 170
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON sourcing_owner_decisions
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''sourcing''::text kind,($1->>''sourcing_case_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 171
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON sourcing_price_reapplications
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''sourcing''::text kind,($1->>''sourcing_case_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 172
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON sourcing_price_reviews
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''sourcing''::text kind,r2.sourcing_case_id id FROM jsonb_populate_record(NULL::sourcing_price_reviews,$1) r0 JOIN sourcing_price_reapplications r1 ON r0.price_request_id=r1.price_request_id JOIN sourcing_cases r2 ON r1.sourcing_case_id=r2.sourcing_case_id');

-- source 0279_journey_fact_incremental_updates 173
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON sourcing_production_exclusions
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''production''::text kind,($1->>''production_order_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 174
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON sourcing_production_factory_transfer_lines
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''production''::text kind,r2.production_order_id id FROM jsonb_populate_record(NULL::sourcing_production_factory_transfer_lines,$1) r0 JOIN sourcing_production_factory_transfers r1 ON r0.factory_decision_id=r1.factory_decision_id JOIN sourcing_production_orders r2 ON r1.production_order_id=r2.production_order_id');

-- source 0279_journey_fact_incremental_updates 175
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON sourcing_production_factory_transfers
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''production''::text kind,($1->>''production_order_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 176
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON sourcing_production_lines
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''production''::text kind,($1->>''production_order_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 177
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON sourcing_production_orders
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''production''::text kind,($1->>''production_order_id'')::uuid id UNION SELECT ''sourcing''::text kind,($1->>''sourcing_case_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 178
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON sourcing_production_receipt_links
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''production''::text kind,($1->>''production_order_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 179
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON sourcing_production_reports
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''production''::text kind,($1->>''production_order_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 180
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON sourcing_production_shipments
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''production''::text kind,($1->>''production_order_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 181
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON sourcing_production_transitions
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''production''::text kind,($1->>''production_order_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 182
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON sourcing_style_revisions
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''sourcing''::text kind,($1->>''sourcing_case_id'')::uuid id');

-- source 0279_journey_fact_incremental_updates 183
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_preparation_material_versions FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT $1->>''resource_kind'' AS kind,($1->>''resource_id'')::uuid AS id');

-- source 0279_journey_fact_incremental_updates 184
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_preparation_responsibilities FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT $1->>''resource_kind'' AS kind,($1->>''resource_id'')::uuid AS id');

-- source 0279_journey_fact_incremental_updates 185
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_preparation_rule_adoptions FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT $1->>''resource_kind'' AS kind,($1->>''resource_id'')::uuid AS id');

-- source 0279_journey_fact_incremental_updates 186
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON acceptance_sla_clock_resources FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT $1->>''resource_kind'' AS kind,($1->>''resource_id'')::uuid AS id');

-- source 0279_journey_fact_incremental_updates 187
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OF enabled,manual_access_disabled OR DELETE ON app_users FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''task''::text kind,a.task_id id FROM digital_production_task_access a WHERE a.assignee_id=($1->>''id'')::uuid');

-- source 0279_journey_fact_incremental_updates 188
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OF user_id,active,employed OR DELETE ON identity_mappings FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''task''::text kind,a.task_id id FROM digital_production_task_access a WHERE a.assignee_id=($1->>''user_id'')::uuid');

-- source 0279_journey_fact_incremental_updates 189
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OF user_id,role_code,revoked_at OR DELETE ON user_role_assignments FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''task''::text kind,a.task_id id FROM digital_production_task_access a WHERE a.assignee_id=($1->>''user_id'')::uuid');

-- source 0279_journey_fact_incremental_updates 190
CREATE TRIGGER journey_fact_dirty BEFORE UPDATE OF enabled ON business_roles FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''task''::text kind,a.task_id id FROM digital_production_task_access a JOIN user_role_assignments u ON u.user_id=a.assignee_id WHERE u.role_code=$1->>''role_code'' AND u.revoked_at IS NULL');

-- source 0279_journey_fact_incremental_updates 191
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_production_deadline_policies FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''task''::text kind,a.task_id id FROM digital_production_task_access a WHERE a.task_kind=$1->>''node_key''');

-- source 0279_journey_fact_incremental_updates 192
CREATE TRIGGER journey_fact_dirty BEFORE UPDATE OF version,business_now ON acceptance_sla_clock_scenarios FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT resource_kind kind,resource_id id FROM acceptance_sla_clock_resources WHERE scenario_id=($1->>''scenario_id'')::uuid');

-- source 0279_journey_fact_incremental_updates 193
CREATE TRIGGER journey_fact_dirty BEFORE INSERT ON audit_events FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''task''::text kind,digital_journey_uuid($1->>''entity_id'') id WHERE $1->>''action''=''digital_task_reassigned'' UNION SELECT ''order'',digital_journey_uuid($1->>''entity_id'') WHERE $1->>''action''=''digital_source_attached''');

-- source 0279_journey_fact_incremental_updates 194
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON rework_todos FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''sourcing''::text kind,digital_journey_uuid($1->>''entity_id'') id WHERE $1->>''entity_type''=''sourcing_case'' AND $1->>''todo_type''=''business_action'' AND $1->>''category'' IN (''sourcing_ie_quote'',''sourcing_management_decision'',''sourcing_owner_approval'') AND $1->>''entity_id'' ~ ''^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$''');

-- source 0279_journey_fact_incremental_updates 195
CREATE TRIGGER journey_fact_dirty BEFORE INSERT ON operation_events FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''rework''::text kind,digital_journey_uuid($1->>''entity_id'') id WHERE $1->>''entity_type''=''rework_order'' AND $1->>''action''=''rework.work_task.assignment_confirm'' AND $1->>''entity_id'' ~ ''^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$''');

-- source 0279_journey_fact_incremental_updates 196
CREATE INDEX journey_fact_material_evidence ON digital_preparation_material_versions USING gin ((body->'evidenceIds'));

-- source 0279_journey_fact_incremental_updates 197
CREATE TRIGGER journey_fact_dirty BEFORE UPDATE OF status OR DELETE ON attachments FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''source''::text kind,b.source_id id FROM digital_development_attachment_bindings b WHERE b.attachment_id=($1->>''attachment_id'')::uuid UNION SELECT ''source'',b.source_id FROM digital_development_inherited_files b WHERE b.attachment_id=($1->>''attachment_id'')::uuid UNION SELECT ''order'',b.production_order_id FROM digital_instruction_attachment_bindings b WHERE b.attachment_id=($1->>''attachment_id'')::uuid UNION SELECT ''order'',b.production_order_id FROM digital_budget_attachment_bindings b WHERE b.attachment_id=($1->>''attachment_id'')::uuid UNION SELECT b.resource_kind,b.resource_id FROM digital_preparation_material_versions b WHERE (b.body->''evidenceIds'') ? ($1->>''attachment_id'')');

-- source 0280_journey_selection_facts 1
-- A small selector separate from the full native facts/SLA JSON. List reads
-- can select only these columns without loading every mother's complete model.
-- The existing source/applied/calculation/clock versions bind both publications.
ALTER TABLE digital_journey_fact_models
 ADD COLUMN selection_json jsonb,
 ADD COLUMN selection_fingerprint text,
 ADD COLUMN selection_integrity text,
 ADD COLUMN selection_full_json jsonb,
 ADD COLUMN selection_full_integrity text,
 ADD COLUMN selection_expires_at timestamptz,
 ADD CONSTRAINT journey_selection_complete CHECK (
  (selection_json IS NULL AND selection_fingerprint IS NULL AND selection_integrity IS NULL AND selection_expires_at IS NULL AND selection_full_json IS NULL AND selection_full_integrity IS NULL) OR
  (selection_json IS NOT NULL AND jsonb_typeof(selection_json)='object'
   AND selection_json->>'version' IS NOT DISTINCT FROM 'journey-selection-v1'
   AND selection_fingerprint IS NOT NULL AND selection_fingerprint ~ '^[0-9a-f]{64}$'
   AND selection_integrity IS NOT NULL AND selection_integrity ~ '^[0-9a-f]{32}$'
   AND selection_full_json IS NOT NULL AND jsonb_typeof(selection_full_json)='object' AND selection_full_json->>'version' IS NOT DISTINCT FROM 'journey-selection-v1'
   AND jsonb_typeof(selection_full_json->'frames') IS NOT DISTINCT FROM 'array' AND jsonb_array_length(selection_full_json->'frames')>0
   AND selection_full_integrity IS NOT NULL AND selection_full_integrity ~ '^[0-9a-f]{32}$')
 );

-- source 0280_journey_selection_facts 2
CREATE INDEX digital_journey_selection_expiry
 ON digital_journey_fact_models(selection_expires_at,resource_kind,resource_id)
 WHERE selection_expires_at IS NOT NULL AND clock_scenario_id IS NULL;

-- source 0280_journey_selection_facts 3
COMMENT ON COLUMN digital_journey_fact_models.selection_json IS
 'Rebuildable native selector, not a user DTO or cached grant; pending/expired/version-mismatched facts cannot be presented as current.';

-- source 0280_journey_selection_facts 4
COMMENT ON COLUMN digital_journey_fact_models.selection_full_json IS
 'Small native boolean/time frames only; a request must prove current complete source/order/field/link visibility before using them. No user authorization result is stored.';

-- source 0281_fixed_timeline_adoptions 1
-- Opt-in only. No historical adoption, target backfill or automatic activation.
CREATE TABLE digital_timeline_standard_versions (
 standard_id uuid PRIMARY KEY,
 version integer NOT NULL UNIQUE CHECK(version>0),
 unified_configuration_id uuid NOT NULL REFERENCES digital_sla_configurations(configuration_id),
 development_version integer NOT NULL REFERENCES digital_development_cycle_standards(version),
 planning_json jsonb NOT NULL CHECK(jsonb_typeof(planning_json)='object'),
 created_by uuid NOT NULL REFERENCES app_users(id),
 request_key uuid NOT NULL UNIQUE,
 recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- source 0281_fixed_timeline_adoptions 2
CREATE TRIGGER digital_timeline_standard_immutable BEFORE UPDATE OR DELETE ON digital_timeline_standard_versions
 FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0281_fixed_timeline_adoptions 3
REVOKE ALL ON digital_timeline_standard_versions FROM PUBLIC;

-- source 0281_fixed_timeline_adoptions 4
GRANT SELECT,INSERT ON digital_timeline_standard_versions TO CURRENT_USER;

-- source 0281_fixed_timeline_adoptions 5
ALTER TABLE digital_development_sla_plans ADD COLUMN timeline_schema_version smallint NOT NULL DEFAULT 1 CHECK(timeline_schema_version IN(1,2));

-- source 0281_fixed_timeline_adoptions 6
ALTER TABLE digital_development_sla_plans ADD COLUMN route_schema_version smallint NOT NULL DEFAULT 1 CHECK(route_schema_version IN(1,2));

-- source 0281_fixed_timeline_adoptions 7
ALTER TABLE digital_development_sla_plans ADD COLUMN initial_adoption_input jsonb;

-- source 0281_fixed_timeline_adoptions 8
ALTER TABLE digital_development_sla_plans ADD CONSTRAINT development_timeline_initial_input CHECK((timeline_schema_version=1 AND route_schema_version=1 AND initial_adoption_input IS NULL) OR (timeline_schema_version=2 AND route_schema_version=2 AND initial_adoption_input IS NOT NULL AND jsonb_typeof(initial_adoption_input)='object'));

-- source 0281_fixed_timeline_adoptions 9
ALTER TABLE digital_sla_plans ADD COLUMN timeline_schema_version smallint NOT NULL DEFAULT 1 CHECK(timeline_schema_version IN(1,2));

-- source 0281_fixed_timeline_adoptions 10
ALTER TABLE digital_sla_plans ADD COLUMN route_schema_version smallint NOT NULL DEFAULT 1 CHECK(route_schema_version IN(1,2));

-- source 0281_fixed_timeline_adoptions 11
ALTER TABLE digital_sla_plans ADD COLUMN initial_adoption_input jsonb;

-- source 0281_fixed_timeline_adoptions 12
ALTER TABLE digital_sla_plans ADD CONSTRAINT order_timeline_initial_input CHECK((timeline_schema_version=1 AND route_schema_version=1 AND initial_adoption_input IS NULL) OR (timeline_schema_version=2 AND route_schema_version=2 AND initial_adoption_input IS NOT NULL AND jsonb_typeof(initial_adoption_input)='object'));

-- source 0281_fixed_timeline_adoptions 13
CREATE TABLE digital_timeline_adoptions (
 adoption_id uuid PRIMARY KEY,
 resource_kind text NOT NULL CHECK(resource_kind IN ('source','order')),
 source_id uuid REFERENCES digital_production_sources(source_id),
 production_order_id uuid REFERENCES digital_production_orders(production_order_id),
 round_number integer NOT NULL CHECK(round_number>0),
 timeline_schema_version integer NOT NULL DEFAULT 2 CHECK(timeline_schema_version=2),
 route_schema_version integer NOT NULL DEFAULT 2 CHECK(route_schema_version=2),
 input_snapshot jsonb NOT NULL CHECK(jsonb_typeof(input_snapshot)='object'),
 identity_hash text NOT NULL CHECK(identity_hash ~ '^[0-9a-f]{64}$'),
 creation_event_ref text NOT NULL CHECK(length(btrim(creation_event_ref))>0),
 business_time jsonb NOT NULL CHECK(jsonb_typeof(business_time)='object'),
 created_by uuid NOT NULL REFERENCES app_users(id),
 recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CHECK((resource_kind='source' AND source_id IS NOT NULL AND production_order_id IS NULL)
    OR (resource_kind='order' AND production_order_id IS NOT NULL AND source_id IS NULL)),
 CHECK(input_snapshot->>'timelineSchemaVersion' IS NOT DISTINCT FROM '2'
   AND input_snapshot->>'routeSchemaVersion' IS NOT DISTINCT FROM '2'),
 UNIQUE(adoption_id,identity_hash)
);

-- source 0281_fixed_timeline_adoptions 14
CREATE UNIQUE INDEX digital_timeline_source_adoption ON digital_timeline_adoptions(source_id,round_number) WHERE source_id IS NOT NULL;

-- source 0281_fixed_timeline_adoptions 15
CREATE UNIQUE INDEX digital_timeline_order_adoption ON digital_timeline_adoptions(production_order_id) WHERE production_order_id IS NOT NULL;

-- source 0281_fixed_timeline_adoptions 16
CREATE TRIGGER digital_timeline_adoption_immutable BEFORE UPDATE OR DELETE ON digital_timeline_adoptions
 FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0281_fixed_timeline_adoptions 17
CREATE TABLE digital_timeline_target_revisions (
 target_revision_id uuid PRIMARY KEY,
 adoption_id uuid NOT NULL,
 identity_hash text NOT NULL,
 scope_ref text NOT NULL CHECK(length(btrim(scope_ref))>0),
 line_id uuid REFERENCES digital_production_po_lines(line_id),
 revision integer NOT NULL CHECK(revision>0),
 change_kind text NOT NULL CHECK(change_kind IN ('initial','customer_date_change','scope_addition')),
 goal_anchor jsonb NOT NULL CHECK(jsonb_typeof(goal_anchor)='object'),
 targets_json jsonb NOT NULL CHECK(jsonb_typeof(targets_json)='array' AND jsonb_array_length(targets_json)>0),
 source_event_ref text NOT NULL CHECK(length(btrim(source_event_ref))>0),
 created_by uuid NOT NULL REFERENCES app_users(id),
 business_time jsonb NOT NULL CHECK(jsonb_typeof(business_time)='object'),
 recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 request_key uuid NOT NULL UNIQUE,
 FOREIGN KEY(adoption_id,identity_hash) REFERENCES digital_timeline_adoptions(adoption_id,identity_hash),
 UNIQUE(adoption_id,scope_ref,revision)
);

-- source 0281_fixed_timeline_adoptions 18
CREATE TRIGGER digital_timeline_target_immutable BEFORE UPDATE OR DELETE ON digital_timeline_target_revisions
 FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0281_fixed_timeline_adoptions 19
REVOKE ALL ON digital_timeline_adoptions,digital_timeline_target_revisions FROM PUBLIC;

-- source 0281_fixed_timeline_adoptions 20
GRANT SELECT,INSERT ON digital_timeline_adoptions,digital_timeline_target_revisions TO CURRENT_USER;

-- source 0281_fixed_timeline_adoptions 21
COMMENT ON TABLE digital_timeline_adoptions IS 'Immutable opt-in v2 inputs. Retry reads this snapshot, never current settings; disabling new adoption does not downgrade existing v2.';

-- source 0281_fixed_timeline_adoptions 22
COMMENT ON TABLE digital_timeline_target_revisions IS 'Fixed per-consumer targets. Only original adoption, genuine new scope or approved customer-H change appends; no forecast/progress/standard refresh.';

-- source 0281_fixed_timeline_adoptions 23
CREATE TRIGGER journey_fact_dirty BEFORE INSERT ON digital_timeline_adoptions
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ($1->>''resource_kind'')::text kind,coalesce(($1->>''production_order_id'')::uuid,($1->>''source_id'')::uuid) id');

-- source 0281_fixed_timeline_adoptions 24
CREATE TRIGGER journey_fact_dirty BEFORE INSERT ON digital_timeline_target_revisions
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT a.resource_kind AS kind,coalesce(a.production_order_id,a.source_id) AS id FROM digital_timeline_adoptions a WHERE a.adoption_id=($1->>''adoption_id'')::uuid');

-- source 0281_fixed_timeline_adoptions 25
-- Independent native operations. No combined third step, inferred split SLA,
-- copied completion or historical task migration is installed here.
CREATE TABLE digital_timeline_craft_steps (
 step_id uuid PRIMARY KEY,
 adoption_id uuid NOT NULL REFERENCES digital_timeline_adoptions(adoption_id),
 resource_kind text NOT NULL CHECK(resource_kind IN ('source','order')),
 source_id uuid REFERENCES digital_production_sources(source_id),
 production_order_id uuid REFERENCES digital_production_orders(production_order_id),
 route_ref uuid NOT NULL,
 round_number integer NOT NULL CHECK(round_number>0),
 craft_kind text NOT NULL CHECK(craft_kind IN ('embroidery','printing')),
 sequence integer NOT NULL CHECK(sequence IN (1,2)),
 scope_ref text NOT NULL CHECK(length(btrim(scope_ref))>0),
 canonical_work_ref text NOT NULL CHECK(length(btrim(canonical_work_ref))>0),
 planning_parameter_ref text,
 planning_minutes numeric CHECK(planning_minutes>=0),
 calendar_ref text CHECK(calendar_ref IN ('continuous','natural_days','beijing_sunday_excluded')),
 responsibility_sla_ref text,
 responsibility_minutes numeric CHECK(responsibility_minutes>=0),
 responsibility_calendar text CHECK(responsibility_calendar IN ('continuous','natural_days','beijing_sunday_excluded')),
 adopted_version text NOT NULL CHECK(adopted_version ~ '^[0-9a-f]{64}$'),
 source_event_ref text NOT NULL CHECK(length(btrim(source_event_ref))>0),
 created_by uuid NOT NULL REFERENCES app_users(id),
 recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CHECK((resource_kind='source' AND source_id IS NOT NULL AND production_order_id IS NULL)
    OR (resource_kind='order' AND production_order_id IS NOT NULL AND source_id IS NULL)),
 UNIQUE(route_ref,craft_kind),UNIQUE(route_ref,sequence),
 FOREIGN KEY(adoption_id,adopted_version) REFERENCES digital_timeline_adoptions(adoption_id,identity_hash)
);

-- source 0281_fixed_timeline_adoptions 26
CREATE TABLE digital_timeline_task_positions (
 task_id uuid PRIMARY KEY REFERENCES digital_production_tasks(task_id),
 adoption_id uuid NOT NULL REFERENCES digital_timeline_adoptions(adoption_id),
 route_ref uuid NOT NULL,
 route_version integer NOT NULL CHECK(route_version>0),
 route_position integer NOT NULL CHECK(route_position>=0),
 step_id uuid REFERENCES digital_timeline_craft_steps(step_id),
 phase text CHECK(phase IN ('dispatch','work','confirmation','logistics','qc')),
 CHECK((step_id IS NULL)=(phase IS NULL)),
 UNIQUE(route_ref,route_version,route_position)
);

-- source 0281_fixed_timeline_adoptions 27
ALTER TABLE digital_factory_routes ADD COLUMN route_schema_version smallint NOT NULL DEFAULT 1 CHECK(route_schema_version IN(1,2));

-- source 0281_fixed_timeline_adoptions 28
ALTER TABLE digital_factory_routes ADD COLUMN timeline_adoption_id uuid REFERENCES digital_timeline_adoptions(adoption_id);

-- source 0281_fixed_timeline_adoptions 29
ALTER TABLE digital_factory_routes ADD CONSTRAINT factory_route_adoption_version CHECK((route_schema_version=1 AND timeline_adoption_id IS NULL) OR (route_schema_version=2 AND timeline_adoption_id IS NOT NULL));

-- source 0281_fixed_timeline_adoptions 30
CREATE TRIGGER digital_timeline_craft_immutable BEFORE UPDATE OR DELETE ON digital_timeline_craft_steps
 FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0281_fixed_timeline_adoptions 31
CREATE TRIGGER digital_timeline_task_position_immutable BEFORE UPDATE OR DELETE ON digital_timeline_task_positions
 FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0281_fixed_timeline_adoptions 32
CREATE TRIGGER journey_fact_dirty BEFORE INSERT ON digital_timeline_craft_steps
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ($1->>''resource_kind'')::text kind,coalesce(($1->>''production_order_id'')::uuid,($1->>''source_id'')::uuid) id');

-- source 0281_fixed_timeline_adoptions 33
CREATE TRIGGER journey_fact_dirty BEFORE INSERT ON digital_timeline_task_positions
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''task''::text kind,($1->>''task_id'')::uuid id');

-- source 0281_fixed_timeline_adoptions 34
REVOKE ALL ON digital_timeline_craft_steps,digital_timeline_task_positions FROM PUBLIC;

-- source 0281_fixed_timeline_adoptions 35
GRANT SELECT,INSERT ON digital_timeline_craft_steps,digital_timeline_task_positions TO CURRENT_USER;

-- source 0281_fixed_timeline_adoptions 36
-- A genuine later native preparation is a new physical scope. Its frozen
-- additions constrain only that scope; the original order's B is not rewritten.
CREATE TABLE digital_timeline_order_routes (
 route_ref uuid PRIMARY KEY REFERENCES digital_bulk_preparations(preparation_id),
 adoption_id uuid NOT NULL,
 adoption_identity text NOT NULL,
 production_order_id uuid NOT NULL REFERENCES digital_production_orders(production_order_id),
 canonical_route_ref uuid NOT NULL,
 input_snapshot jsonb NOT NULL CHECK(jsonb_typeof(input_snapshot)='object'),
 identity_hash text NOT NULL CHECK(identity_hash ~ '^[0-9a-f]{64}$'),
 source_event_ref text NOT NULL,
 business_time jsonb NOT NULL,
 created_by uuid NOT NULL REFERENCES app_users(id),
 recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 FOREIGN KEY(adoption_id,adoption_identity) REFERENCES digital_timeline_adoptions(adoption_id,identity_hash)
);

-- source 0281_fixed_timeline_adoptions 37
CREATE TRIGGER digital_timeline_order_route_immutable BEFORE UPDATE OR DELETE ON digital_timeline_order_routes
 FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0281_fixed_timeline_adoptions 38
CREATE TRIGGER journey_fact_dirty BEFORE INSERT ON digital_timeline_order_routes
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''order''::text kind,($1->>''production_order_id'')::uuid id');

-- source 0281_fixed_timeline_adoptions 39
REVOKE ALL ON digital_timeline_order_routes FROM PUBLIC;

-- source 0281_fixed_timeline_adoptions 40
GRANT SELECT,INSERT ON digital_timeline_order_routes TO CURRENT_USER;

-- source 0281_fixed_timeline_adoptions 41
CREATE TRIGGER digital_timeline_standard_versions_no_truncate BEFORE TRUNCATE ON digital_timeline_standard_versions
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0281_fixed_timeline_adoptions 42
CREATE TRIGGER digital_timeline_adoptions_no_truncate BEFORE TRUNCATE ON digital_timeline_adoptions
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0281_fixed_timeline_adoptions 43
CREATE TRIGGER digital_timeline_target_revisions_no_truncate BEFORE TRUNCATE ON digital_timeline_target_revisions
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0281_fixed_timeline_adoptions 44
CREATE TRIGGER digital_timeline_craft_steps_no_truncate BEFORE TRUNCATE ON digital_timeline_craft_steps
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0281_fixed_timeline_adoptions 45
CREATE TRIGGER digital_timeline_task_positions_no_truncate BEFORE TRUNCATE ON digital_timeline_task_positions
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0281_fixed_timeline_adoptions 46
CREATE TRIGGER digital_timeline_order_routes_no_truncate BEFORE TRUNCATE ON digital_timeline_order_routes
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0282_journey_fixed_progress_selectors 1
-- Rebuildable v2 selectors add compact fixed-schedule classification frames.
-- Retain v1 writes during the coordinated rolling update; application readers
-- still require their exact calculation/schema version and current source.
-- No fact, adopted target, business event, quantity or grant is rewritten.
ALTER TABLE digital_journey_fact_models DROP CONSTRAINT journey_selection_complete;

-- source 0282_journey_fixed_progress_selectors 2
ALTER TABLE digital_journey_fact_models ADD CONSTRAINT journey_selection_complete CHECK (
 (selection_json IS NULL AND selection_fingerprint IS NULL AND selection_integrity IS NULL AND selection_expires_at IS NULL AND selection_full_json IS NULL AND selection_full_integrity IS NULL) OR
 (selection_json IS NOT NULL AND jsonb_typeof(selection_json)='object'
  AND coalesce(selection_json->>'version' IN ('journey-selection-v1','journey-selection-v2'),false)
  AND selection_fingerprint IS NOT NULL AND selection_fingerprint ~ '^[0-9a-f]{64}$'
  AND selection_integrity IS NOT NULL AND selection_integrity ~ '^[0-9a-f]{32}$'
  AND selection_full_json IS NOT NULL AND jsonb_typeof(selection_full_json)='object'
  AND selection_full_json->>'version' IS NOT DISTINCT FROM selection_json->>'version'
  AND jsonb_typeof(selection_full_json->'frames') IS NOT DISTINCT FROM 'array' AND jsonb_array_length(selection_full_json->'frames')>0
  AND selection_full_integrity IS NOT NULL AND selection_full_integrity ~ '^[0-9a-f]{32}$')
);

-- source 0283_sla_settings_sets 1
-- Reuse the immutable pair established in 0281. No guessed historical pairs,
-- adopted-order updates, standard backfill or new adoption activation.
ALTER TABLE digital_timeline_standard_versions ADD COLUMN reason text NOT NULL DEFAULT '' CHECK(length(reason)<=1000);

-- source 0283_sla_settings_sets 2
ALTER TABLE digital_timeline_standard_versions ADD COLUMN source_standard_id uuid REFERENCES digital_timeline_standard_versions(standard_id);

-- source 0283_sla_settings_sets 3
ALTER TABLE digital_sla_settings_drafts ADD COLUMN set_context_json jsonb CHECK(set_context_json IS NULL OR jsonb_typeof(set_context_json)='object');

-- source 0283_sla_settings_sets 4
CREATE INDEX timeline_standard_pair_history_idx ON digital_timeline_standard_versions(unified_configuration_id,development_version,version DESC);

-- source 0284_order_time_plan_versions 1
-- New per-order planning core only. No adoption/backfill or existing-clock rewrite.
CREATE TABLE digital_order_time_plan_versions (
 plan_version_id uuid PRIMARY KEY,
 resource_kind text NOT NULL CHECK(resource_kind IN ('source','order')),
 source_id uuid REFERENCES digital_production_sources(source_id),
 production_order_id uuid REFERENCES digital_production_orders(production_order_id),
 revision integer NOT NULL CHECK(revision>0),
 input_snapshot jsonb NOT NULL CHECK(jsonb_typeof(input_snapshot)='object'),
 fixed_targets jsonb NOT NULL CHECK(jsonb_typeof(fixed_targets)='object'),
 identity_hash text NOT NULL CHECK(identity_hash ~ '^[0-9a-f]{64}$'),
 change_kind text NOT NULL CHECK(change_kind IN ('initial','arrangement','customer_date_change')),
 source_event_ref text NOT NULL CHECK(length(btrim(source_event_ref))>0),
 business_time jsonb NOT NULL CHECK(jsonb_typeof(business_time)='object'),
 created_by uuid NOT NULL REFERENCES app_users(id),
 request_key text NOT NULL UNIQUE CHECK(length(request_key) BETWEEN 1 AND 200),
 recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CHECK((resource_kind='source' AND source_id IS NOT NULL AND production_order_id IS NULL)
    OR (resource_kind='order' AND production_order_id IS NOT NULL AND source_id IS NULL)),
 CHECK(input_snapshot->>'version' IS NOT DISTINCT FROM 'order-time-input-v1')
);

-- source 0284_order_time_plan_versions 2
CREATE UNIQUE INDEX digital_order_time_source_revision ON digital_order_time_plan_versions(source_id,revision) WHERE source_id IS NOT NULL;

-- source 0284_order_time_plan_versions 3
CREATE UNIQUE INDEX digital_order_time_order_revision ON digital_order_time_plan_versions(production_order_id,revision) WHERE production_order_id IS NOT NULL;

-- source 0284_order_time_plan_versions 4
CREATE TRIGGER digital_order_time_plan_immutable BEFORE UPDATE OR DELETE ON digital_order_time_plan_versions
 FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0284_order_time_plan_versions 5
CREATE TRIGGER digital_order_time_plan_no_truncate BEFORE TRUNCATE ON digital_order_time_plan_versions
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0284_order_time_plan_versions 6
CREATE TRIGGER journey_fact_dirty BEFORE INSERT ON digital_order_time_plan_versions
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ($1->>''resource_kind'')::text kind,coalesce(($1->>''production_order_id'')::uuid,($1->>''source_id'')::uuid) id');

-- source 0284_order_time_plan_versions 7
REVOKE ALL ON digital_order_time_plan_versions FROM PUBLIC;

-- source 0284_order_time_plan_versions 8
GRANT SELECT,INSERT ON digital_order_time_plan_versions TO CURRENT_USER;

-- source 0284_order_time_plan_versions 9
COMMENT ON TABLE digital_order_time_plan_versions IS 'Explicit confirmed order-time policy and applicable graph. Original B is retained except approved H change; original task clocks and actual events are not written here. No GET adoption or current-standard fallback.';

-- source 0285_order_time_settings_and_merchandisers 1
-- Append-only company time definitions. Deleting from history only hides its
-- selectable entry; frozen order payloads and the original definition survive.
CREATE TABLE digital_order_time_standards (
 standard_id uuid PRIMARY KEY,
 version integer NOT NULL UNIQUE CHECK(version>0),
 standard_json jsonb NOT NULL CHECK(jsonb_typeof(standard_json)='object'),
 source_standard_id uuid REFERENCES digital_order_time_standards(standard_id),
 source_reference text,
 created_by uuid NOT NULL REFERENCES app_users(id),
 request_key text NOT NULL UNIQUE CHECK(length(request_key) BETWEEN 1 AND 200),
 recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- source 0285_order_time_settings_and_merchandisers 2
CREATE TABLE digital_order_time_history_events (
 event_id uuid PRIMARY KEY,
 entry_kind text NOT NULL CHECK(entry_kind IN ('order_time','legacy_set','legacy_unified','legacy_development')),
 entry_id text NOT NULL CHECK(length(entry_id) BETWEEN 1 AND 200),
 created_by uuid NOT NULL REFERENCES app_users(id),
 request_key text NOT NULL UNIQUE CHECK(length(request_key) BETWEEN 1 AND 200),
 recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(entry_kind,entry_id)
);

-- source 0285_order_time_settings_and_merchandisers 3
CREATE TRIGGER digital_order_time_standard_immutable BEFORE UPDATE OR DELETE ON digital_order_time_standards
 FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0285_order_time_settings_and_merchandisers 4
CREATE TRIGGER digital_order_time_history_immutable BEFORE UPDATE OR DELETE ON digital_order_time_history_events
 FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0285_order_time_settings_and_merchandisers 5
CREATE TRIGGER digital_order_time_standard_no_truncate BEFORE TRUNCATE ON digital_order_time_standards
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0285_order_time_settings_and_merchandisers 6
CREATE TRIGGER digital_order_time_history_no_truncate BEFORE TRUNCATE ON digital_order_time_history_events
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0285_order_time_settings_and_merchandisers 7
-- Existing primary column and legacy one-secondary contract stay compatible.
-- No old order or sourcing assignment is copied or rewritten by this migration.
ALTER TABLE digital_production_customers ADD COLUMN default_merchandiser_version integer NOT NULL DEFAULT 0 CHECK(default_merchandiser_version>=0);

-- source 0285_order_time_settings_and_merchandisers 8
CREATE TABLE digital_customer_secondary_merchandisers (
 customer_code text NOT NULL REFERENCES digital_production_customers(code),
 user_id uuid NOT NULL REFERENCES app_users(id),
 position integer NOT NULL CHECK(position>0),
 PRIMARY KEY(customer_code,user_id),UNIQUE(customer_code,position)
);

-- source 0285_order_time_settings_and_merchandisers 9
CREATE TABLE digital_order_secondary_merchandisers (
 production_order_id uuid NOT NULL REFERENCES digital_production_orders(production_order_id),
 user_id uuid NOT NULL REFERENCES app_users(id),
 position integer NOT NULL CHECK(position>0),
 PRIMARY KEY(production_order_id,user_id),UNIQUE(production_order_id,position)
);

-- source 0285_order_time_settings_and_merchandisers 10
CREATE TABLE sourcing_case_secondary_merchandisers (
 sourcing_case_id uuid NOT NULL REFERENCES sourcing_cases(sourcing_case_id),
 user_id uuid NOT NULL REFERENCES app_users(id),
 position integer NOT NULL CHECK(position>0),
 PRIMARY KEY(sourcing_case_id,user_id),UNIQUE(sourcing_case_id,position)
);

-- source 0285_order_time_settings_and_merchandisers 11
CREATE INDEX digital_order_secondary_user_idx ON digital_order_secondary_merchandisers(user_id,production_order_id);

-- source 0285_order_time_settings_and_merchandisers 12
CREATE INDEX sourcing_case_secondary_user_idx ON sourcing_case_secondary_merchandisers(user_id,sourcing_case_id);

-- source 0285_order_time_settings_and_merchandisers 13
CREATE FUNCTION sourcing_additional_merchandiser_ids(case_id uuid) RETURNS uuid[] LANGUAGE sql STABLE AS $$
 SELECT coalesce(array_agg(user_id ORDER BY position,user_id),'{}'::uuid[]) FROM (
  SELECT user_id,min(position) AS position FROM (
   SELECT additional_merchandiser_user_id AS user_id,0 AS position FROM sourcing_cases WHERE sourcing_case_id=case_id
   UNION ALL SELECT user_id,position FROM sourcing_case_secondary_merchandisers WHERE sourcing_case_id=case_id
  ) all_assignees WHERE user_id IS NOT NULL GROUP BY user_id
 ) distinct_assignees
$$;

-- source 0285_order_time_settings_and_merchandisers 14
REVOKE ALL ON FUNCTION sourcing_additional_merchandiser_ids(uuid) FROM PUBLIC;

-- source 0285_order_time_settings_and_merchandisers 15
GRANT EXECUTE ON FUNCTION sourcing_additional_merchandiser_ids(uuid) TO CURRENT_USER;

-- source 0285_order_time_settings_and_merchandisers 16
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON digital_order_secondary_merchandisers
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''order''::text AS kind,($1->>''production_order_id'')::uuid AS id');

-- source 0285_order_time_settings_and_merchandisers 17
CREATE TRIGGER journey_fact_dirty BEFORE INSERT OR UPDATE OR DELETE ON sourcing_case_secondary_merchandisers
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''order''::text AS kind,l.production_order_id AS id FROM digital_production_child_links l WHERE l.module=''sourcing'' AND l.child_id=($1->>''sourcing_case_id'')::uuid');

-- source 0285_order_time_settings_and_merchandisers 18
REVOKE ALL ON digital_order_time_standards,digital_order_time_history_events,digital_customer_secondary_merchandisers,digital_order_secondary_merchandisers,sourcing_case_secondary_merchandisers FROM PUBLIC;

-- source 0285_order_time_settings_and_merchandisers 19
GRANT SELECT,INSERT ON digital_order_time_standards,digital_order_time_history_events TO CURRENT_USER;

-- source 0285_order_time_settings_and_merchandisers 20
GRANT SELECT,INSERT,UPDATE,DELETE ON digital_customer_secondary_merchandisers,digital_order_secondary_merchandisers,sourcing_case_secondary_merchandisers TO CURRENT_USER;

-- source 0286_order_time_requests 1
-- New first-effective subjects are explicit. Historical orders are not recast
-- as new drafts and neither their clocks nor their actual records are changed.
ALTER TABLE digital_production_sources ADD COLUMN order_time_managed boolean NOT NULL DEFAULT false;

-- source 0286_order_time_requests 2
ALTER TABLE digital_production_orders ADD COLUMN order_time_managed boolean NOT NULL DEFAULT false;

-- source 0286_order_time_requests 3
CREATE TABLE digital_order_time_subjects (
 resource_kind text NOT NULL CHECK(resource_kind IN ('source','order')),
 source_id uuid REFERENCES digital_production_sources(source_id),
 production_order_id uuid REFERENCES digital_production_orders(production_order_id),
 effective boolean NOT NULL DEFAULT false,
 created_business_time jsonb NOT NULL CHECK(jsonb_typeof(created_business_time)='object'),
 creation_event_ref text NOT NULL,
 production_route jsonb CHECK(production_route IS NULL OR jsonb_typeof(production_route)='object'),
 created_by uuid NOT NULL REFERENCES app_users(id),
 created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CHECK ((resource_kind='source' AND source_id IS NOT NULL AND production_order_id IS NULL)
     OR (resource_kind='order' AND production_order_id IS NOT NULL AND source_id IS NULL)),
 UNIQUE(source_id),UNIQUE(production_order_id)
);

-- source 0286_order_time_requests 4
CREATE TABLE digital_order_time_requests (
 request_id uuid PRIMARY KEY,
 source_id uuid REFERENCES digital_production_sources(source_id),
 production_order_id uuid REFERENCES digital_production_orders(production_order_id),
 state text NOT NULL CHECK(state IN ('needs_designer','pending','returned','withdrawn','applied')),
 version integer NOT NULL DEFAULT 1 CHECK(version>0),
 requested_by uuid NOT NULL REFERENCES app_users(id),
 designer_id uuid NOT NULL REFERENCES app_users(id),
 operation_json jsonb NOT NULL CHECK(jsonb_typeof(operation_json)='object'),
 company_snapshot jsonb NOT NULL CHECK(jsonb_typeof(company_snapshot)='object'),
 submitted_versions jsonb NOT NULL CHECK(jsonb_typeof(submitted_versions)='object'),
 submitted_fingerprint char(64) NOT NULL,
 reason text NOT NULL,
 return_reason text,
 applied_by uuid REFERENCES app_users(id),
 applied_plan_id uuid REFERENCES digital_order_time_plan_versions(plan_version_id),
 result_order_id uuid REFERENCES digital_production_orders(production_order_id),
 result_late_minutes numeric,
 created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CHECK(num_nonnulls(source_id,production_order_id)<=1),
 CHECK((state='applied')=(applied_by IS NOT NULL))
);

-- source 0286_order_time_requests 5
CREATE INDEX digital_order_time_pending_source ON digital_order_time_requests(source_id,state,created_at DESC);

-- source 0286_order_time_requests 6
CREATE INDEX digital_order_time_pending_order ON digital_order_time_requests(production_order_id,state,created_at DESC);

-- source 0286_order_time_requests 7
CREATE INDEX digital_order_time_requester ON digital_order_time_requests(designer_id,state,updated_at DESC);

-- source 0286_order_time_requests 8
CREATE UNIQUE INDEX digital_order_time_one_open_source ON digital_order_time_requests(source_id) WHERE source_id IS NOT NULL AND state IN ('needs_designer','pending');

-- source 0286_order_time_requests 9
CREATE UNIQUE INDEX digital_order_time_one_open_order ON digital_order_time_requests(production_order_id) WHERE production_order_id IS NOT NULL AND state IN ('needs_designer','pending');

-- source 0286_order_time_requests 10
CREATE TABLE digital_order_time_request_events (
 event_id uuid PRIMARY KEY,
 request_id uuid NOT NULL REFERENCES digital_order_time_requests(request_id),
 request_version integer NOT NULL,
 actor_id uuid NOT NULL REFERENCES app_users(id),
 action text NOT NULL CHECK(action IN ('submitted','handed_to_designer','returned','withdrawn','applied')),
 payload jsonb NOT NULL,
 business_time jsonb NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(request_id,request_version)
);

-- source 0286_order_time_requests 11
CREATE TRIGGER digital_order_time_request_history BEFORE UPDATE OR DELETE ON digital_order_time_request_events
 FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0286_order_time_requests 12
REVOKE ALL ON digital_order_time_subjects,digital_order_time_requests,digital_order_time_request_events FROM PUBLIC;

-- source 0286_order_time_requests 13
GRANT SELECT,INSERT,UPDATE ON digital_order_time_subjects,digital_order_time_requests TO CURRENT_USER;

-- source 0286_order_time_requests 14
GRANT SELECT,INSERT ON digital_order_time_request_events TO CURRENT_USER;

-- source 0287_whole_order_deletion 1
-- A business tombstone, not a physical purge. Native facts and durable links
-- remain intact; readers/writers consult the exact immutable object scope.
CREATE TABLE digital_whole_order_deletions (
 deletion_id uuid PRIMARY KEY,
 source_id uuid UNIQUE REFERENCES digital_production_sources(source_id),
 production_order_id uuid UNIQUE REFERENCES digital_production_orders(production_order_id),
 actor_id uuid NOT NULL REFERENCES app_users(id),
 operation_event_id uuid NOT NULL REFERENCES operation_events(event_id),
 request_id text NOT NULL,
 idempotency_key text NOT NULL,
 preview_revision text NOT NULL CHECK(length(preview_revision)=64),
 scope_json jsonb NOT NULL,
 deleted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(source_id IS NOT NULL OR production_order_id IS NOT NULL)
);

-- source 0287_whole_order_deletion 2
CREATE TABLE digital_whole_order_deleted_objects (
 object_kind text NOT NULL,
 object_id uuid NOT NULL,
 deletion_id uuid NOT NULL REFERENCES digital_whole_order_deletions(deletion_id),
 PRIMARY KEY(object_kind,object_id)
);

-- source 0287_whole_order_deletion 3
CREATE INDEX digital_whole_order_deleted_objects_deletion ON digital_whole_order_deleted_objects(deletion_id);

-- source 0287_whole_order_deletion 4
CREATE TRIGGER digital_whole_order_deletions_immutable BEFORE UPDATE OR DELETE ON digital_whole_order_deletions FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0287_whole_order_deletion 5
CREATE TRIGGER digital_whole_order_deleted_objects_immutable BEFORE UPDATE OR DELETE ON digital_whole_order_deleted_objects FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0287_whole_order_deletion 6
CREATE FUNCTION digital_whole_order_active(kind text,id uuid) RETURNS boolean
LANGUAGE sql STABLE AS $$
 SELECT NOT EXISTS(SELECT 1 FROM digital_whole_order_deleted_objects d WHERE d.object_kind=kind AND d.object_id=id)
$$;

-- source 0287_whole_order_deletion 7
CREATE FUNCTION guard_whole_order_deletion_insert() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT access_is_root_actor(NEW.actor_id) OR NOT EXISTS(
  SELECT 1 FROM operation_events e WHERE e.event_id=NEW.operation_event_id AND e.actor_id=NEW.actor_id
   AND e.request_id=NEW.request_id AND e.action='digital.whole_order.delete'
   AND e.actor_roles @> ARRAY['root_superuser']::text[]
   AND e.after_state->>'deletionId'=NEW.deletion_id::text
   AND e.after_state->>'revision'=NEW.preview_revision
 ) THEN RAISE EXCEPTION 'whole order deletion requires current Root and matching audit' USING ERRCODE='42501'; END IF;
 RETURN NEW;
END;
$$;

-- source 0287_whole_order_deletion 8
CREATE TRIGGER whole_order_deletion_audit BEFORE INSERT ON digital_whole_order_deletions
 FOR EACH ROW EXECUTE FUNCTION guard_whole_order_deletion_insert();

-- source 0287_whole_order_deletion 9
CREATE FUNCTION guard_whole_order_deleted_object() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM digital_whole_order_deletions d,
  jsonb_to_recordset(d.scope_json->'objects') AS o(kind text,id uuid)
  WHERE d.deletion_id=NEW.deletion_id AND o.kind=NEW.object_kind AND o.id=NEW.object_id
 ) THEN RAISE EXCEPTION 'deleted object must belong to confirmed whole order scope' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END;
$$;

-- source 0287_whole_order_deletion 10
CREATE TRIGGER whole_order_deleted_object_scope BEFORE INSERT ON digital_whole_order_deleted_objects
 FOR EACH ROW EXECUTE FUNCTION guard_whole_order_deleted_object();

-- source 0287_whole_order_deletion 11
-- Preserve the standalone receiving guard. Only this same audited whole-order
-- transaction, after its own reworks are deleted, may close the owned batch.
CREATE OR REPLACE FUNCTION guard_receiving_batch_root_update()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  event_record operation_events%ROWTYPE;
  action_name text:=nullif(current_setting('dx_rework.receiving_root_action',true),'');
  delivery_increment bigint;
BEGIN
  IF OLD.deleted_at IS NOT NULL THEN RAISE EXCEPTION 'deleted receiving batch is immutable' USING ERRCODE='55000'; END IF;
  IF NEW.receiving_batch_id IS DISTINCT FROM OLD.receiving_batch_id
     OR NEW.created_by IS DISTINCT FROM OLD.created_by
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.version<>OLD.version+1 OR NEW.updated_at<=OLD.updated_at
     OR NEW.updated_by IS NULL OR NEW.last_operation_event_id IS NULL OR NEW.last_request_id IS NULL
  THEN RAISE EXCEPTION 'invalid receiving batch correction shape' USING ERRCODE='23514'; END IF;

  IF action_name='append_other_factory' THEN
    SELECT * INTO event_record FROM operation_events event
    WHERE event.event_id=NEW.last_operation_event_id AND event.request_id=NEW.last_request_id
      AND event.actor_id=NEW.updated_by AND event.authorization_capability='receiving:create'
      AND event.action='receiving.receipt.create' AND event.entity_type='receiving_receipt'
      AND event.after_state->>'receivingBatchId'=NEW.receiving_batch_id::text
      AND event.after_state->>'receivingSource'='other_factory';
    IF event_record.event_id IS NULL
       OR COALESCE(event_record.after_state->>'deliveryNoteIncrement','') !~ '^[1-9][0-9]*$'
    THEN RAISE EXCEPTION 'other factory delivery-note update requires matching trusted receiving event' USING ERRCODE='55000'; END IF;
    delivery_increment:=(event_record.after_state->>'deliveryNoteIncrement')::bigint;
    IF NEW.style_no IS DISTINCT FROM OLD.style_no
       OR NEW.document_quantity_adjustment<>OLD.document_quantity_adjustment
       OR NEW.actual_quantity_adjustment<>OLD.actual_quantity_adjustment
       OR NEW.defective_quantity_adjustment<>OLD.defective_quantity_adjustment
       OR NEW.deleted_at IS DISTINCT FROM OLD.deleted_at
       OR NEW.deleted_by IS DISTINCT FROM OLD.deleted_by
       OR NEW.delivery_note_quantity IS DISTINCT FROM OLD.delivery_note_quantity+delivery_increment
    THEN RAISE EXCEPTION 'other factory delivery-note update does not match receiving event' USING ERRCODE='23514'; END IF;
    RETURN NEW;
  END IF;

  IF action_name NOT IN ('correct','merge')
     AND EXISTS(SELECT 1 FROM rework_orders rework WHERE rework.source_receiving_batch_id=OLD.receiving_batch_id)
     AND NOT (action_name='delete' AND EXISTS(
       SELECT 1 FROM digital_whole_order_deleted_objects b
       JOIN digital_whole_order_deletions d USING(deletion_id)
       WHERE b.object_kind='receiving_batch' AND b.object_id=OLD.receiving_batch_id
        AND d.actor_id=NEW.updated_by AND d.request_id=NEW.last_request_id
        AND NOT EXISTS(SELECT 1 FROM rework_orders r WHERE r.source_receiving_batch_id=OLD.receiving_batch_id
          AND (r.status<>'deleted' OR NOT EXISTS(SELECT 1 FROM digital_whole_order_deleted_objects ro
            WHERE ro.object_kind='rework' AND ro.object_id=r.rework_order_id AND ro.deletion_id=d.deletion_id)))
     ))
  THEN RAISE EXCEPTION 'receiving batch is locked after rework initiation' USING ERRCODE='55000'; END IF;
  SELECT * INTO event_record FROM operation_events event
  WHERE event.event_id=NEW.last_operation_event_id AND event.request_id=NEW.last_request_id
    AND event.actor_id=NEW.updated_by AND event.authorization_capability='receiving:correct'
    AND event.actor_roles @> ARRAY['root_superuser']::text[]
    AND event.entity_type='receiving_batch' AND event.entity_id=NEW.receiving_batch_id::text;
  IF event_record.event_id IS NULL THEN RAISE EXCEPTION 'receiving batch change requires trusted root audit event' USING ERRCODE='55000'; END IF;

  IF action_name IN ('correct','merge') THEN
    IF event_record.action<>(CASE WHEN action_name='merge' THEN 'receiving.batch.merge' ELSE 'receiving.batch.correct' END)
       OR NEW.deleted_at IS DISTINCT FROM OLD.deleted_at OR NEW.deleted_by IS DISTINCT FROM OLD.deleted_by
       OR (NEW.document_quantity_adjustment+(SELECT COALESCE(sum(document_quantity),0) FROM receiving_receipts WHERE receiving_batch_id=NEW.receiving_batch_id))<=0
       OR (NEW.actual_quantity_adjustment+(SELECT COALESCE(sum(actual_quantity),0) FROM receiving_receipts WHERE receiving_batch_id=NEW.receiving_batch_id))<0
       OR event_record.after_state->>'styleNo' IS DISTINCT FROM NEW.style_no
       OR (event_record.after_state->>'documentQuantity')::bigint IS DISTINCT FROM (NEW.document_quantity_adjustment+(SELECT COALESCE(sum(document_quantity),0) FROM receiving_receipts WHERE receiving_batch_id=NEW.receiving_batch_id))
       OR (event_record.after_state->>'actualQuantity')::bigint IS DISTINCT FROM (NEW.actual_quantity_adjustment+(SELECT COALESCE(sum(actual_quantity),0) FROM receiving_receipts WHERE receiving_batch_id=NEW.receiving_batch_id))
    THEN RAISE EXCEPTION 'receiving correction does not match root audit event' USING ERRCODE='23514'; END IF;
    RETURN NEW;
  END IF;
  IF action_name='delete' THEN
    IF event_record.action<>'receiving.batch.delete' OR NEW.style_no IS DISTINCT FROM OLD.style_no
       OR NEW.document_quantity_adjustment<>OLD.document_quantity_adjustment OR NEW.actual_quantity_adjustment<>OLD.actual_quantity_adjustment
       OR NEW.deleted_at IS NULL OR NEW.deleted_by IS DISTINCT FROM NEW.updated_by
       OR event_record.after_state->>'deleted' IS DISTINCT FROM 'true'
    THEN RAISE EXCEPTION 'receiving deletion does not match root audit event' USING ERRCODE='23514'; END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'receiving batch history is immutable' USING ERRCODE='55000';
END;
$$;

-- source 0287_whole_order_deletion 12
CREATE TABLE digital_whole_order_delete_requests (
 actor_id uuid NOT NULL REFERENCES app_users(id),
 idempotency_key text NOT NULL,
 input_hash text NOT NULL CHECK(length(input_hash)=64),
 PRIMARY KEY(actor_id,idempotency_key)
);

-- source 0287_whole_order_deletion 13
CREATE TRIGGER whole_order_delete_request_immutable BEFORE UPDATE OR DELETE ON digital_whole_order_delete_requests
 FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0288_automatic_quotation_sources 1
-- Additive provenance. Existing manual quotations and frozen budgets are untouched.
ALTER TABLE digital_quotation_documents ADD COLUMN assembly jsonb
 CHECK(assembly IS NULL OR (jsonb_typeof(assembly)='object' AND assembly->>'schemaVersion'='1'));

-- source 0288_automatic_quotation_sources 2
ALTER TABLE digital_quotation_versions ADD COLUMN assembly jsonb
 CHECK(assembly IS NULL OR (jsonb_typeof(assembly)='object' AND assembly->>'schemaVersion'='1'));

-- source 0289_special_craft_library 1
-- Immutable library versions; no historic order or human role is rewritten.
CREATE TABLE digital_special_craft_versions (
 craft_id uuid NOT NULL,
 version integer NOT NULL CHECK(version>0),
 definition jsonb NOT NULL CHECK(jsonb_typeof(definition)='object'),
 created_by uuid NOT NULL REFERENCES app_users(id),
 recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(craft_id,version)
);

-- source 0289_special_craft_library 2
CREATE TABLE digital_special_craft_heads (
 craft_id uuid PRIMARY KEY,
 current_version integer NOT NULL CHECK(current_version>0),
 FOREIGN KEY(craft_id,current_version) REFERENCES digital_special_craft_versions(craft_id,version)
);

-- source 0289_special_craft_library 3
CREATE TRIGGER digital_special_craft_versions_immutable
 BEFORE UPDATE OR DELETE ON digital_special_craft_versions
 FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0289_special_craft_library 4
CREATE TRIGGER digital_special_craft_heads_no_delete
 BEFORE DELETE ON digital_special_craft_heads
 FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0289_special_craft_library 5
ALTER TABLE digital_timeline_craft_steps DROP CONSTRAINT digital_timeline_craft_steps_craft_kind_check;

-- source 0289_special_craft_library 6
ALTER TABLE digital_timeline_craft_steps ADD CHECK(craft_kind IN ('embroidery','printing','special'));

-- source 0289_special_craft_library 7
ALTER TABLE digital_timeline_craft_steps DROP CONSTRAINT digital_timeline_craft_steps_sequence_check;

-- source 0289_special_craft_library 8
ALTER TABLE digital_timeline_craft_steps ADD CHECK(sequence BETWEEN 1 AND 64);

-- source 0289_special_craft_library 9
ALTER TABLE digital_timeline_craft_steps DROP CONSTRAINT digital_timeline_craft_steps_route_ref_craft_kind_key;

-- source 0289_special_craft_library 10
ALTER TABLE digital_timeline_craft_steps ADD COLUMN special_craft jsonb;

-- source 0289_special_craft_library 11
ALTER TABLE digital_timeline_craft_steps ADD COLUMN special_craft_id uuid GENERATED ALWAYS AS ((special_craft->>'id')::uuid) STORED;

-- source 0289_special_craft_library 12
ALTER TABLE digital_timeline_craft_steps ADD COLUMN special_craft_version integer GENERATED ALWAYS AS ((special_craft->>'version')::integer) STORED;

-- source 0289_special_craft_library 13
ALTER TABLE digital_timeline_craft_steps ADD CHECK((craft_kind='special')=(special_craft IS NOT NULL));

-- source 0289_special_craft_library 14
ALTER TABLE digital_timeline_craft_steps ADD FOREIGN KEY(special_craft_id,special_craft_version) REFERENCES digital_special_craft_versions(craft_id,version);

-- source 0289_special_craft_library 15
CREATE UNIQUE INDEX digital_craft_builtin_once ON digital_timeline_craft_steps(route_ref,craft_kind) WHERE craft_kind<>'special';

-- source 0289_special_craft_library 16
CREATE UNIQUE INDEX digital_craft_special_once ON digital_timeline_craft_steps(route_ref,special_craft_id) WHERE craft_kind='special';

-- source 0289_special_craft_library 17
ALTER TABLE digital_factory_routes DROP CONSTRAINT digital_factory_routes_secondary_craft_check;

-- source 0289_special_craft_library 18
ALTER TABLE digital_factory_routes ADD CHECK(secondary_craft IN ('无','印花','绣花','印绣花','特殊工艺'));

-- source 0290_bulk_washing 1
-- Normal bulk washing keeps immutable adopted arrangements and events.
-- Native factory allocation, receipt and packing quantities are not copied.
CREATE TABLE digital_bulk_washing_plans (
 plan_id uuid PRIMARY KEY,
 production_order_id uuid NOT NULL REFERENCES digital_production_orders(production_order_id),
 line_id uuid NOT NULL REFERENCES digital_production_po_lines(line_id),
 version integer NOT NULL CHECK(version>0),
 document jsonb NOT NULL CHECK(jsonb_typeof(document)='object'),
 created_by uuid NOT NULL REFERENCES app_users(id),
 recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(production_order_id,line_id,version),
 UNIQUE(plan_id,production_order_id)
);

-- source 0290_bulk_washing 2
CREATE TABLE digital_bulk_washing_events (
 event_id uuid PRIMARY KEY,
 production_order_id uuid NOT NULL REFERENCES digital_production_orders(production_order_id),
 plan_id uuid NOT NULL,
 scope_id text NOT NULL,
 quantity_version text NOT NULL,
 sequence integer NOT NULL CHECK(sequence>0),
 kind text NOT NULL CHECK(kind IN ('send','return','factory_start','factory_complete','inspection','receipt_link','void')),
 payload jsonb NOT NULL CHECK(jsonb_typeof(payload)='object'),
 occurred_at timestamptz,
 recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 actor_id uuid NOT NULL REFERENCES app_users(id),
 FOREIGN KEY(plan_id,production_order_id) REFERENCES digital_bulk_washing_plans(plan_id,production_order_id),
 UNIQUE(production_order_id,scope_id,sequence)
);

-- source 0290_bulk_washing 3
ALTER TABLE digital_production_po_lines ADD COLUMN bulk_washing_plan_id uuid REFERENCES digital_bulk_washing_plans(plan_id);

-- source 0290_bulk_washing 4
-- Disposable projection, always checked against the current native quantity
-- version. Immutable events above remain the only washing evidence.
CREATE TABLE digital_bulk_washing_receipt_coverage (
 receipt_id uuid PRIMARY KEY REFERENCES receiving_receipts(receipt_id),
 production_order_id uuid NOT NULL REFERENCES digital_production_orders(production_order_id),
 line_id uuid NOT NULL REFERENCES digital_production_po_lines(line_id),
 quantity_version text NOT NULL,
 qualified bigint CHECK(qualified>=0),
 plan_id uuid REFERENCES digital_bulk_washing_plans(plan_id),
 factory_sources jsonb NOT NULL DEFAULT '[]'::jsonb CHECK(jsonb_typeof(factory_sources)='array'),
 refreshed_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- source 0290_bulk_washing 5
CREATE TRIGGER digital_bulk_washing_plans_immutable BEFORE UPDATE OR DELETE ON digital_bulk_washing_plans
 FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0290_bulk_washing 6
CREATE TRIGGER digital_bulk_washing_events_immutable BEFORE UPDATE OR DELETE ON digital_bulk_washing_events
 FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0290_bulk_washing 7
CREATE TRIGGER digital_bulk_washing_plans_no_truncate BEFORE TRUNCATE ON digital_bulk_washing_plans
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0290_bulk_washing 8
CREATE TRIGGER digital_bulk_washing_events_no_truncate BEFORE TRUNCATE ON digital_bulk_washing_events
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0290_bulk_washing 9
CREATE TRIGGER journey_fact_dirty BEFORE INSERT ON digital_bulk_washing_plans
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''order''::text kind,($1->>''production_order_id'')::uuid id');

-- source 0290_bulk_washing 10
CREATE TRIGGER journey_fact_dirty BEFORE INSERT ON digital_bulk_washing_events
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''order''::text kind,($1->>''production_order_id'')::uuid id');

-- source 0291_receiving_without_production_pilot 1
-- Receipt identity comes from shipped production, factory, cutting PO and immutable receipt audit.
-- Supplier pilot controls risk supervision only; no historical receipt is rewritten.
CREATE OR REPLACE FUNCTION guard_sourcing_production_receipt_link()
RETURNS trigger LANGUAGE plpgsql AS $production_receipt$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM receiving_receipts receipt
    JOIN sourcing_production_shipments shipment
      ON shipment.production_order_id=NEW.production_order_id AND shipment.factory_decision_id IS NOT DISTINCT FROM NEW.factory_decision_id
    JOIN sourcing_production_factory_orders production
      ON production.production_order_id=shipment.production_order_id AND production.factory_decision_id IS NOT DISTINCT FROM shipment.factory_decision_id
    JOIN operation_events event
      ON event.event_id=NEW.operation_event_id
    WHERE receipt.receipt_id=NEW.receipt_id
      AND receipt.operation_event_id=NEW.operation_event_id
      AND (receipt.received_at AT TIME ZONE 'Asia/Shanghai')::date>=shipment.shipped_on
      AND event.action='receiving.receipt.create'
      AND event.entity_type='receiving_receipt'
      AND event.entity_id=NEW.receipt_id::text
      AND event.after_state->>'factoryDecisionId' IS NOT DISTINCT FROM NEW.factory_decision_id::text
      AND (
        (
          receipt.cutting_order_id IS NULL
          AND EXISTS(SELECT 1 FROM sourcing_factory_execution_lines(production.production_order_id,production.sourcing_decision_id) allocation WHERE allocation.position=1 AND allocation.quantity>0)
          AND EXISTS (
            SELECT 1
            FROM sourcing_style_aliases alias
            WHERE alias.sourcing_case_id=production.sourcing_case_id
              AND alias.position=1
              AND upper(btrim(alias.style_no))=upper(btrim(receipt.style_no))
          )
          AND event.after_state->>'productionOrderId'=NEW.production_order_id::text
        )
        OR
        (
          receipt.cutting_order_id IS NOT NULL
          AND event.after_state->>'cuttingOrderId'=receipt.cutting_order_id::text
          AND EXISTS (
            SELECT 1
            FROM cutting_orders cutting
            JOIN sourcing_style_aliases alias
              ON alias.sourcing_case_id=cutting.sourcing_case_id
             AND alias.position=cutting.sourcing_line_position
            WHERE cutting.cutting_order_id=receipt.cutting_order_id
              AND cutting.sourcing_case_id=production.sourcing_case_id
              AND EXISTS(SELECT 1 FROM sourcing_factory_execution_lines(production.production_order_id,production.sourcing_decision_id) allocation WHERE allocation.position=cutting.sourcing_line_position AND allocation.quantity>0)
              AND upper(btrim(alias.style_no))=upper(btrim(receipt.style_no))
          )
          AND NOT EXISTS (
            SELECT 1
            FROM sourcing_production_exclusions exclusion
            WHERE exclusion.production_order_id=production.production_order_id
          )
        )
      )
  ) THEN
    RAISE EXCEPTION 'receipt link must match shipped production source and actual receipt audit'
      USING ERRCODE='55000';
  END IF;
  RETURN NEW;
END;
$production_receipt$;

-- source 0292_customer_comment_occurrences 1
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

-- source 0292_customer_comment_occurrences 2
CREATE FUNCTION guard_development_comment_time() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM digital_development_final_comments c WHERE c.comment_id=NEW.comment_id
   AND (c.occurred_at IS NULL OR (NEW.precision='instant' AND NEW.occurred_at=c.occurred_at))) THEN
  RAISE EXCEPTION 'known original customer occurrence cannot be overridden' USING ERRCODE='55000';
 END IF;
 RETURN NEW;
END; $$;

-- source 0292_customer_comment_occurrences 3
CREATE TRIGGER comment_time_scope BEFORE INSERT ON digital_development_comment_times
 FOR EACH ROW EXECUTE FUNCTION guard_development_comment_time();

-- source 0292_customer_comment_occurrences 4
CREATE TRIGGER immutable_history BEFORE UPDATE OR DELETE ON digital_development_comment_times
 FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0292_customer_comment_occurrences 5
CREATE TRIGGER no_truncate BEFORE TRUNCATE ON digital_development_comment_times
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0292_customer_comment_occurrences 6
CREATE TRIGGER journey_fact_dirty BEFORE INSERT ON digital_development_comment_times
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT ''source''::text kind,($1->>''source_id'')::uuid id');

-- source 0293_budget_washing_fee_supplements 1
-- An explicitly published washing-only revision retains the original budget
-- document format and approved quote basis. Adopted sourcing/contracts remain
-- pinned to their original version; no backfill or automatic fee is created.
ALTER TABLE digital_budget_versions ADD COLUMN washing_supplement jsonb
 CHECK(washing_supplement IS NULL OR coalesce((jsonb_typeof(washing_supplement)='object'
  AND washing_supplement->>'kind'='washing_fee'
  AND washing_supplement->>'action' IN ('new','adjust')
  AND jsonb_typeof(washing_supplement->'baseVersion')='number'
  AND jsonb_typeof(washing_supplement->'reason')='string'
  AND length(btrim(washing_supplement->>'reason')) BETWEEN 1 AND 2000),false));

-- source 0293_budget_washing_fee_supplements 2
-- A narrow washing supplement keeps its already adopted quote basis rather
-- than silently adopting a later customer quote or changing a contract. All
-- ordinary new budget publications retain the original current-quote guard.
CREATE OR REPLACE FUNCTION guard_customer_quotation_budget_publication() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE basis digital_budget_versions%ROWTYPE; old_rows jsonb; new_rows jsonb; changed jsonb; target text;
BEGIN
 IF NEW.washing_supplement IS NOT NULL THEN
  SELECT * INTO basis FROM digital_budget_versions WHERE production_order_id=NEW.production_order_id
   AND version=(NEW.washing_supplement->>'baseVersion')::integer;
  target:=NEW.washing_supplement->>'rowId';
  IF NOT FOUND OR NEW.version<>basis.version+1 OR NEW.quote_id IS DISTINCT FROM basis.quote_id
   OR NEW.quote_version IS DISTINCT FROM basis.quote_version
   OR (NEW.document-'rows') IS DISTINCT FROM (basis.document-'rows')
   OR NOT EXISTS(SELECT 1 FROM digital_production_po_lines l JOIN digital_bulk_washing_plans p ON p.plan_id=l.bulk_washing_plan_id
    WHERE l.production_order_id=NEW.production_order_id AND l.line_id::text=NEW.washing_supplement->>'lineId'
     AND p.document->'arrangement'->>'mode'<>'none') THEN
   RAISE EXCEPTION 'washing supplement must retain its original order, budget and quote basis' USING ERRCODE='23514';
  END IF;
  SELECT coalesce(jsonb_agg(r ORDER BY position),'[]') INTO old_rows FROM jsonb_array_elements(basis.document->'rows') WITH ORDINALITY x(r,position) WHERE r->>'rowId' IS DISTINCT FROM target;
  SELECT coalesce(jsonb_agg(r ORDER BY position),'[]') INTO new_rows FROM jsonb_array_elements(NEW.document->'rows') WITH ORDINALITY x(r,position) WHERE r->>'rowId' IS DISTINCT FROM target;
  SELECT r INTO changed FROM jsonb_array_elements(NEW.document->'rows') r WHERE r->>'rowId'=target;
  IF old_rows IS DISTINCT FROM new_rows OR changed IS NULL OR changed->>'section' IS DISTINCT FROM '外发工序'
   OR changed->>'category' IS DISTINCT FROM '洗水'
   OR (SELECT count(*) FROM jsonb_array_elements(NEW.document->'rows') r WHERE r->>'rowId'=target)<>1
   OR (NEW.washing_supplement->>'action'='new' AND EXISTS(SELECT 1 FROM jsonb_array_elements(basis.document->'rows') r WHERE r->>'rowId'=target))
   OR (NEW.washing_supplement->>'action'='adjust' AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(basis.document->'rows') r
     WHERE r->>'rowId'=target AND r->>'section'='外发工序' AND r->>'category'='洗水')) THEN
   RAISE EXCEPTION 'washing supplement may only add or adjust its washing row' USING ERRCODE='23514';
  END IF;
  IF NEW.washing_supplement->>'action'='adjust' AND NOT EXISTS(
   SELECT 1 FROM digital_production_po_lines l JOIN digital_bulk_washing_plans p ON p.plan_id=l.bulk_washing_plan_id
   WHERE l.production_order_id=NEW.production_order_id AND l.line_id::text=NEW.washing_supplement->>'lineId'
    AND p.document->'fee'->>'kind'='budget_row' AND p.document->'fee'->>'rowId'=target
  ) THEN RAISE EXCEPTION 'washing adjustment must match this PO current fee reference' USING ERRCODE='23514'; END IF;
  IF EXISTS(SELECT 1 FROM digital_commercial_order_rules WHERE production_order_id=NEW.production_order_id) AND (
   NEW.quote_id IS NULL OR NOT EXISTS(SELECT 1 FROM digital_quotation_versions v JOIN digital_production_orders o ON o.production_order_id=NEW.production_order_id
    WHERE v.quote_id=NEW.quote_id AND v.version=NEW.quote_version AND v.customer_code=o.customer_code AND v.confirmed_quote_total=NEW.confirmed_quote_total)
   OR NEW.budget_comparable_total IS NULL OR NEW.budget_comparable_total>NEW.confirmed_quote_total) THEN
   RAISE EXCEPTION 'washing supplement exceeds its original confirmed quotation basis' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END IF;
 IF EXISTS(SELECT 1 FROM digital_commercial_order_rules WHERE production_order_id=NEW.production_order_id) THEN
  IF NEW.quote_id IS NULL OR NOT EXISTS(
   SELECT 1 FROM digital_quotation_documents q JOIN digital_quotation_versions v ON v.quote_id=q.quote_id AND v.version=q.confirmed_version
    JOIN digital_production_orders o ON o.production_order_id=q.production_order_id AND o.customer_code=v.customer_code
   WHERE q.production_order_id=NEW.production_order_id AND q.quote_id=NEW.quote_id AND q.confirmed_version=NEW.quote_version
     AND v.confirmed_quote_total=NEW.confirmed_quote_total
  ) OR NEW.budget_comparable_total IS NULL OR NEW.budget_comparable_total>NEW.confirmed_quote_total THEN
   RAISE EXCEPTION 'new budget requires current confirmed customer quotation within limit' USING ERRCODE='23514';
  END IF;
 END IF;
 RETURN NEW;
END $$;

-- source 0294_receiving_correction_provenance 1
-- Original and backfilled receipts retain their real provenance when Root
-- appends a quantity correction. Existing events/corrections remain immutable.
ALTER TABLE receiving_receipt_corrections DROP CONSTRAINT receiving_receipt_corrections_receiving_source_check;

-- source 0294_receiving_correction_provenance 2
ALTER TABLE receiving_receipt_corrections ADD CONSTRAINT receiving_receipt_corrections_receiving_source_check
  CHECK(receiving_source IN ('legacy','initial','backfill','jiashun','other_factory'));

-- source 0294_receiving_correction_provenance 3
-- The original receiving/operation audit contract uses textual request IDs.
-- Preserve the same real HTTP correlation ID instead of inventing a UUID.
ALTER TABLE receiving_receipt_corrections ALTER COLUMN request_id TYPE text USING request_id::text;

-- source 0294_receiving_correction_provenance 4
ALTER TABLE receiving_receipt_corrections ADD CONSTRAINT receiving_receipt_corrections_request_id_check
  CHECK(request_id ~ '^[A-Za-z0-9._:-]{1,128}$');

-- source 0295_order_time_rewash_input 1
-- Versioned rewash plans are appended by the original authorized arrangement.
-- Keep every old snapshot, immutable-history trigger and privilege unchanged.
ALTER TABLE digital_order_time_plan_versions
 DROP CONSTRAINT digital_order_time_plan_versions_input_snapshot_check1;

-- source 0295_order_time_rewash_input 2
ALTER TABLE digital_order_time_plan_versions
 ADD CONSTRAINT digital_order_time_plan_input_version CHECK (
  CASE input_snapshot->>'version'
   WHEN 'order-time-input-v1' THEN
    NOT (input_snapshot ? 'rewashing') OR input_snapshot->'rewashing'='[]'::jsonb
   WHEN 'order-time-input-rewash-v1' THEN
    resource_kind='order' AND
    CASE WHEN jsonb_typeof(input_snapshot->'rewashing')='array'
     THEN jsonb_array_length(input_snapshot->'rewashing')>0 ELSE false END
   ELSE false
  END
 );

-- source 0295_order_time_rewash_input 3
COMMENT ON CONSTRAINT digital_order_time_plan_input_version ON digital_order_time_plan_versions IS
 'Original v1 snapshots remain readable; explicit rewash-v1 requires an order and a nonempty rewash collection. Exact work, scope, introduction and frozen-policy validation remains in the original plan writer/reader.';

-- source 0296_development_first_publication 1
-- A reserved identity retains its original owner and uniqueness. Only a
-- successful native publication appends evidence of first effective creation.
ALTER TABLE digital_production_sources
 ADD COLUMN draft_reserved boolean;

-- source 0296_development_first_publication 2
ALTER TABLE digital_production_sources ALTER COLUMN draft_reserved SET DEFAULT false;

-- source 0296_development_first_publication 3
CREATE TABLE digital_development_first_publications (
 source_id uuid PRIMARY KEY REFERENCES digital_production_sources(source_id),
 event_id uuid NOT NULL UNIQUE REFERENCES audit_events(id),
 business_time jsonb NOT NULL CHECK (jsonb_typeof(business_time)='object')
);

-- source 0296_development_first_publication 4
CREATE TRIGGER digital_development_first_publication_immutable
 BEFORE UPDATE OR DELETE OR TRUNCATE ON digital_development_first_publications
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0296_development_first_publication 5
CREATE VIEW digital_development_source_lifecycle AS
 SELECT s.source_id, p.event_id AS first_event_id, p.business_time AS first_business_time,
  p.source_id IS NULL AND o.source_id IS NULL AND (
   s.draft_reserved IS TRUE OR
   (s.draft_reserved IS NULL AND coalesce(d.status='draft',false) AND r.source_id IS NULL)
  ) AS is_draft
 FROM digital_production_sources s
 LEFT JOIN digital_development_documents d USING(source_id)
 LEFT JOIN digital_development_revision_sources r USING(source_id)
 LEFT JOIN digital_production_orders o USING(source_id)
 LEFT JOIN digital_development_first_publications p USING(source_id);

-- source 0296_development_first_publication 7
-- Bind a new UAT reservation to its scenario without treating it as an effective
-- SLA event. Same-transaction provenance and the identities are still required.
CREATE OR REPLACE FUNCTION acceptance_sla_clock_guard_resource() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE reserved boolean; root_created timestamptz; root_actor uuid; root_xid text; source uuid; audit_actor uuid; audit_action text; audit_entity text; audit_xid text; scene acceptance_sla_clock_scenarios%ROWTYPE;
BEGIN
 SELECT * INTO STRICT scene FROM acceptance_sla_clock_scenarios WHERE scenario_id=NEW.scenario_id;
 IF NEW.resource_kind='source' THEN
  SELECT created_at,created_by,xmin::text,draft_reserved INTO root_created,root_actor,root_xid,reserved FROM digital_production_sources WHERE source_id=NEW.resource_id;
 ELSE
  SELECT created_at,created_by,xmin::text,source_id INTO root_created,root_actor,root_xid,source FROM digital_production_orders WHERE production_order_id=NEW.resource_id;
  IF source IS NOT NULL AND NOT EXISTS(SELECT 1 FROM acceptance_sla_clock_resources WHERE resource_kind='source' AND resource_id=source AND scenario_id=NEW.scenario_id)
   THEN RAISE EXCEPTION 'Acceptance order source must belong to the same scenario'; END IF;
 END IF;
 SELECT actor_id,action,entity_id,xmin::text INTO audit_actor,audit_action,audit_entity,audit_xid FROM audit_events WHERE id=NEW.audit_event_id;
 IF root_created IS NULL OR root_created<scene.created_at OR root_xid<>(txid_current()%4294967296)::text
  OR audit_xid<>(txid_current()%4294967296)::text OR audit_entity<>NEW.resource_id::text
  OR audit_action IS DISTINCT FROM (CASE WHEN NEW.resource_kind='source' AND reserved IS TRUE THEN 'digital_source_draft_reserved'
     WHEN NEW.resource_kind='source' THEN 'digital_source_created' ELSE 'digital_order_created' END)
  OR (reserved IS TRUE AND root_actor IS DISTINCT FROM audit_actor)
  OR NOT EXISTS(SELECT 1 FROM identity_mappings i JOIN app_users u ON u.id=i.user_id WHERE i.user_id=root_actor AND u.enabled AND coalesce((to_jsonb(u)->>'manual_access_disabled')::boolean,false)=false AND i.provider='dingtalk' AND i.corp_id=scene.corporation_id AND i.provider_user_id LIKE 'uat-%' AND i.union_id LIKE 'uat-union-%' AND i.active AND i.employed)
  OR NOT EXISTS(SELECT 1 FROM identity_mappings i JOIN app_users u ON u.id=i.user_id WHERE i.user_id=audit_actor AND u.enabled AND coalesce((to_jsonb(u)->>'manual_access_disabled')::boolean,false)=false AND i.provider='dingtalk' AND i.corp_id=scene.corporation_id AND i.provider_user_id LIKE 'uat-%' AND i.union_id LIKE 'uat-union-%' AND i.active AND i.employed)
 THEN RAISE EXCEPTION 'Only newly created UAT business resources may join an Acceptance clock'; END IF;
 RETURN NEW;
END;
$$;

-- source 0296_development_first_publication 8
-- The existing enrollment trigger also covers the new publication evidence.
CREATE OR REPLACE FUNCTION guard_preparation_evidence_identity() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE previous digital_preparation_material_versions; origin audit_events;
BEGIN
 IF NEW.resource_kind='order' THEN
  IF NOT EXISTS(SELECT 1 FROM digital_production_orders WHERE production_order_id=NEW.resource_id) THEN RAISE EXCEPTION 'preparation order missing' USING ERRCODE='23514';END IF;
 ELSE
  IF NOT EXISTS(SELECT 1 FROM digital_production_sources WHERE source_id=NEW.resource_id) THEN RAISE EXCEPTION 'preparation source missing' USING ERRCODE='23514';END IF;
  IF EXISTS(SELECT 1 FROM digital_development_source_lifecycle WHERE source_id=NEW.resource_id AND is_draft) THEN
   RAISE EXCEPTION 'preparation source not published' USING ERRCODE='23514';
  END IF;
 END IF;
 IF TG_TABLE_NAME='digital_preparation_material_versions' THEN
  PERFORM pg_advisory_xact_lock(hashtextextended('preparation-material:'||NEW.resource_kind||':'||NEW.resource_id::text||':'||NEW.kind||':'||NEW.scope_ref,0));
  SELECT * INTO previous FROM digital_preparation_material_versions WHERE resource_kind=NEW.resource_kind AND resource_id=NEW.resource_id AND kind=NEW.kind AND scope_ref=NEW.scope_ref ORDER BY version DESC LIMIT 1;
  IF previous.record_id IS NULL THEN
   IF NEW.version<>1 THEN RAISE EXCEPTION 'preparation first version must be one' USING ERRCODE='23514';END IF;
  ELSIF NEW.record_id<>previous.record_id OR NEW.version<>previous.version+1 THEN
   RAISE EXCEPTION 'preparation correction must append current same-scope record' USING ERRCODE='23514';
  END IF;
 ELSIF TG_TABLE_NAME='digital_preparation_rule_adoptions' THEN
 IF NEW.creation_event_id IS NOT NULL THEN
  SELECT * INTO origin FROM audit_events WHERE id=NEW.creation_event_id;
  IF origin IS NULL OR origin.entity_id<>NEW.resource_id::text OR NOT (
   (origin.actor_id=NEW.adopted_by AND origin.action=(CASE WHEN NEW.resource_kind='order' THEN 'digital_order_created' ELSE 'digital_source_created' END))
   OR (NEW.resource_kind='source' AND origin.action='digital_development_first_published'
    AND origin.after_state->>'createdBy'=NEW.adopted_by::text
    AND EXISTS(SELECT 1 FROM digital_development_first_publications WHERE source_id=NEW.resource_id AND event_id=origin.id))
  ) THEN
   RAISE EXCEPTION 'preparation enrollment needs its original creation event' USING ERRCODE='23514';
  END IF;
 END IF;
 END IF;
 RETURN NEW;
END $$;

-- source 0297_preorder_preparation_material_evidence 1
-- Reserve-stage preorder material evidence remains local to the original source.
-- The first-publication, enrollment and responsibility guards stay in force.
CREATE OR REPLACE FUNCTION guard_preparation_evidence_identity() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE previous digital_preparation_material_versions; origin audit_events;
BEGIN
 IF NEW.resource_kind='order' THEN
  IF NOT EXISTS(SELECT 1 FROM digital_production_orders WHERE production_order_id=NEW.resource_id) THEN RAISE EXCEPTION 'preparation order missing' USING ERRCODE='23514';END IF;
 ELSE
  IF NOT EXISTS(SELECT 1 FROM digital_production_sources WHERE source_id=NEW.resource_id) THEN RAISE EXCEPTION 'preparation source missing' USING ERRCODE='23514';END IF;
  IF EXISTS(SELECT 1 FROM digital_development_source_lifecycle WHERE source_id=NEW.resource_id AND is_draft) THEN
   IF TG_TABLE_NAME<>'digital_preparation_material_versions' THEN
    RAISE EXCEPTION 'preparation source not published' USING ERRCODE='23514';
   END IF;
   IF NEW.kind NOT IN ('design_handover','material_investment') OR NEW.scope_ref<>'whole'
    OR NOT EXISTS(SELECT 1 FROM digital_development_documents d WHERE d.source_id=NEW.resource_id AND d.status='draft'
      AND d.document->'customerOrderDraft'->>'withOrder'='true' AND d.document->'customerOrderDraft'->>'stage'='preorder'
      AND (NEW.kind<>'design_handover' OR NEW.state<>'ready' OR d.version::text=NEW.body->>'sourceDocumentVersion')
      AND EXISTS(SELECT 1 FROM jsonb_array_elements(d.document->'materials') item
        WHERE item->>'category'<>'辅料' AND btrim(item->>'name')<>'' AND btrim(item->>'quantity')<>''))
   THEN RAISE EXCEPTION 'preparation draft only permits current preorder material evidence' USING ERRCODE='23514'; END IF;
   IF NEW.kind='material_investment' AND NOT EXISTS(
    SELECT 1 FROM (SELECT h.state,h.body FROM digital_preparation_material_versions h
     WHERE h.resource_kind='source' AND h.resource_id=NEW.resource_id AND h.kind='design_handover' AND h.scope_ref='whole'
     ORDER BY h.version DESC LIMIT 1) h
    WHERE h.state='ready' AND h.body->'investmentScopeBasis'->>'fingerprint'=NEW.body->'investmentScopeBasis'->>'fingerprint'
   ) THEN RAISE EXCEPTION 'preorder investment requires its effective handover' USING ERRCODE='23514'; END IF;
  END IF;
 END IF;
 IF TG_TABLE_NAME='digital_preparation_material_versions' THEN
  PERFORM pg_advisory_xact_lock(hashtextextended('preparation-material:'||NEW.resource_kind||':'||NEW.resource_id::text||':'||NEW.kind||':'||NEW.scope_ref,0));
  SELECT * INTO previous FROM digital_preparation_material_versions WHERE resource_kind=NEW.resource_kind AND resource_id=NEW.resource_id AND kind=NEW.kind AND scope_ref=NEW.scope_ref ORDER BY version DESC LIMIT 1;
  IF previous.record_id IS NULL THEN
   IF NEW.version<>1 THEN RAISE EXCEPTION 'preparation first version must be one' USING ERRCODE='23514';END IF;
  ELSIF NEW.record_id<>previous.record_id OR NEW.version<>previous.version+1 THEN
   RAISE EXCEPTION 'preparation correction must append current same-scope record' USING ERRCODE='23514';
  END IF;
 ELSIF TG_TABLE_NAME='digital_preparation_rule_adoptions' THEN
 IF NEW.creation_event_id IS NOT NULL THEN
  SELECT * INTO origin FROM audit_events WHERE id=NEW.creation_event_id;
  IF origin IS NULL OR origin.entity_id<>NEW.resource_id::text OR NOT (
   (origin.actor_id=NEW.adopted_by AND origin.action=(CASE WHEN NEW.resource_kind='order' THEN 'digital_order_created' ELSE 'digital_source_created' END))
   OR (NEW.resource_kind='source' AND origin.action='digital_development_first_published'
    AND origin.after_state->>'createdBy'=NEW.adopted_by::text
    AND EXISTS(SELECT 1 FROM digital_development_first_publications WHERE source_id=NEW.resource_id AND event_id=origin.id))
  ) THEN
   RAISE EXCEPTION 'preparation enrollment needs its original creation event' USING ERRCODE='23514';
  END IF;
 END IF;
 END IF;
 RETURN NEW;
END $$;

-- source 0298_designer_workbench_commercial_policy 1
-- Stamp the policy only on roots born after this migration. An older source
-- keeps its original quotation authority when it later becomes a formal order.
ALTER TABLE digital_production_sources
 ADD COLUMN workbench_commercial_policy text CHECK (workbench_commercial_policy = 'designer_quote_v1');

-- source 0298_designer_workbench_commercial_policy 2
ALTER TABLE digital_production_sources
 ALTER COLUMN workbench_commercial_policy SET DEFAULT 'designer_quote_v1';

-- source 0298_designer_workbench_commercial_policy 3
ALTER TABLE digital_commercial_order_rules
 ADD COLUMN workbench_commercial_policy text CHECK (workbench_commercial_policy = 'designer_quote_v1');

-- source 0298_designer_workbench_commercial_policy 4
-- Preserve the original quote_v1 enrolment and its frozen budget protections.
-- A later attachment of a source does not change this immutable order record.
CREATE OR REPLACE FUNCTION enrol_customer_quotation_policy() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO digital_commercial_order_rules(production_order_id,adopted_by,workbench_commercial_policy)
 VALUES(NEW.production_order_id,NEW.created_by,
   CASE WHEN NEW.source_id IS NULL THEN 'designer_quote_v1' ELSE (
     SELECT s.workbench_commercial_policy FROM digital_production_sources s WHERE s.source_id=NEW.source_id
   ) END);
 RETURN NEW;
END $$;

-- source 0299_auxiliary_catalog_reference_pricing 1
ALTER TABLE auxiliary_catalog_items
  ADD COLUMN reference_unit_price numeric(16,6),
  ADD COLUMN reference_pricing_unit text,
  ADD CONSTRAINT auxiliary_catalog_current_reference_pricing CHECK (
    (reference_unit_price IS NULL AND reference_pricing_unit IS NULL)
    OR (reference_unit_price IS NOT NULL AND reference_unit_price >= 0 AND reference_unit_price <> 'NaN'::numeric AND reference_pricing_unit IS NOT NULL
        AND length(btrim(reference_pricing_unit)) BETWEEN 1 AND 100)
  );

-- source 0299_auxiliary_catalog_reference_pricing 2
ALTER TABLE auxiliary_catalog_versions
  ADD COLUMN reference_unit_price numeric(16,6),
  ADD COLUMN reference_pricing_unit text,
  ADD CONSTRAINT auxiliary_catalog_historical_reference_pricing CHECK (
    (reference_unit_price IS NULL AND reference_pricing_unit IS NULL)
    OR (reference_unit_price IS NOT NULL AND reference_unit_price >= 0 AND reference_unit_price <> 'NaN'::numeric AND reference_pricing_unit IS NOT NULL
        AND length(btrim(reference_pricing_unit)) BETWEEN 1 AND 100)
  );

-- source 0300_workbench_quotation_review 1
-- R4 storage is additive. R6 will authorize any new commercial write routes.
CREATE TABLE digital_quotation_pricing_drafts (
  quote_id uuid NOT NULL REFERENCES digital_quotation_documents(quote_id),
  actor_id uuid NOT NULL REFERENCES app_users(id),
  quote_version integer NOT NULL CHECK (quote_version > 0),
  pricing jsonb NOT NULL CHECK (jsonb_typeof(pricing) = 'object'),
  updated_at timestamptz NOT NULL,
  PRIMARY KEY (quote_id, actor_id)
);

-- source 0300_workbench_quotation_review 2
CREATE TABLE digital_quotation_line_reviews (
  review_id uuid PRIMARY KEY,
  quote_id uuid NOT NULL REFERENCES digital_quotation_documents(quote_id),
  round_number integer NOT NULL CHECK (round_number > 0),
  row_id uuid NOT NULL,
  field text NOT NULL CHECK (field IN ('consumption', 'unitPrice')),
  return_quote_version integer NOT NULL CHECK (return_quote_version > 0),
  return_field_version integer CHECK (return_field_version > 0),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 500),
  return_actor uuid NOT NULL REFERENCES app_users(id),
  return_at timestamptz NOT NULL,
  recipient_id uuid NOT NULL REFERENCES app_users(id),
  resubmit_field_version integer,
  resubmit_actor uuid REFERENCES app_users(id),
  resubmit_at timestamptz,
  resolve_actor uuid REFERENCES app_users(id),
  resolve_at timestamptz,
  CHECK (num_nonnulls(resubmit_field_version, resubmit_actor, resubmit_at) IN (0, 3)),
  CHECK (resubmit_field_version IS NULL OR resubmit_field_version > coalesce(return_field_version, 0)),
  CHECK ((resolve_actor IS NULL) = (resolve_at IS NULL)),
  CHECK (resolve_at IS NULL OR resubmit_at IS NOT NULL)
);

-- source 0300_workbench_quotation_review 3
CREATE UNIQUE INDEX digital_quotation_one_open_review_per_field
  ON digital_quotation_line_reviews(quote_id, round_number, row_id, field)
  WHERE resolve_at IS NULL;

-- source 0300_workbench_quotation_review 4
ALTER TABLE digital_quotation_versions ADD COLUMN workbench_pricing jsonb
  CHECK (workbench_pricing IS NULL OR jsonb_typeof(workbench_pricing) = 'object');

-- source 0301_secondary_craft_quotation_approval 1
CREATE TABLE digital_secondary_craft_quote_revisions (
  revision_id uuid NOT NULL UNIQUE,
  quote_id uuid NOT NULL REFERENCES digital_quotation_documents(quote_id),
  row_id uuid NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  round_number integer NOT NULL CHECK (round_number > 0),
  stage text NOT NULL CHECK (stage IN ('development','bulk')),
  scope_id uuid NOT NULL,
  source_version integer NOT NULL CHECK (source_version > 0),
  basis text NOT NULL CHECK (basis ~ '^[0-9a-f]{64}$'),
  author_id uuid NOT NULL REFERENCES app_users(id),
  submitted boolean NOT NULL,
  approver_id uuid REFERENCES app_users(id),
  supplier_id uuid REFERENCES supplier_catalog_items(supplier_id),
  supplier_version integer,
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
  requirement jsonb NOT NULL CHECK (jsonb_typeof(requirement) = 'object'),
  recorded_at timestamptz NOT NULL,
  PRIMARY KEY (quote_id,row_id,revision),
  UNIQUE (quote_id,row_id,revision,approver_id),
  FOREIGN KEY (supplier_id,supplier_version) REFERENCES supplier_catalog_versions(supplier_id,version) MATCH FULL,
  CHECK (submitted = (approver_id IS NOT NULL))
);

-- source 0301_secondary_craft_quotation_approval 2
CREATE TABLE digital_secondary_craft_quote_decisions (
  decision_id uuid PRIMARY KEY,
  quote_id uuid NOT NULL,
  row_id uuid NOT NULL,
  revision integer NOT NULL,
  actor_id uuid NOT NULL,
  decision text NOT NULL CHECK (decision IN ('approved','returned')),
  reason text NOT NULL CHECK (length(reason) <= 500 AND (decision <> 'returned' OR length(btrim(reason)) > 0)),
  decided_at timestamptz NOT NULL,
  UNIQUE (quote_id,row_id,revision),
  FOREIGN KEY (quote_id,row_id,revision,actor_id)
    REFERENCES digital_secondary_craft_quote_revisions(quote_id,row_id,revision,approver_id)
);

-- source 0301_secondary_craft_quotation_approval 3
CREATE TRIGGER digital_secondary_craft_revisions_immutable
  BEFORE UPDATE OR DELETE ON digital_secondary_craft_quote_revisions
  FOR EACH ROW EXECUTE FUNCTION reject_operation_event_mutation();

-- source 0301_secondary_craft_quotation_approval 4
CREATE TRIGGER digital_secondary_craft_decisions_immutable
  BEFORE UPDATE OR DELETE ON digital_secondary_craft_quote_decisions
  FOR EACH ROW EXECUTE FUNCTION reject_operation_event_mutation();

-- source 0301_secondary_craft_quotation_approval 5
CREATE FUNCTION guard_secondary_craft_approver() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE approver uuid;
BEGIN
  IF TG_TABLE_NAME='digital_secondary_craft_quote_revisions' AND NOT (to_jsonb(NEW)->>'submitted')::boolean THEN RETURN NEW; END IF;
  approver:=coalesce(to_jsonb(NEW)->>'approver_id',to_jsonb(NEW)->>'actor_id')::uuid;
  PERFORM pg_advisory_xact_lock_shared(hashtext('dx_rework:owner_group_guard'));
  IF NOT EXISTS (SELECT 1 FROM business_module_owner_bindings b
    JOIN app_users u ON u.id=b.user_id AND u.enabled AND NOT u.manual_access_disabled
    JOIN access_security_policy p ON p.policy_key='primary'
    JOIN identity_mappings i ON i.user_id=u.id AND i.provider='dingtalk' AND i.corp_id=p.dingtalk_corp_id AND i.active AND i.employed
    JOIN user_role_assignments a ON a.user_id=u.id AND a.role_code='owner_group' AND a.revoked_at IS NULL
    JOIN business_roles r ON r.role_code=a.role_code AND r.enabled
    WHERE b.member_key='wu_yunfeng' AND u.id=approver AND NOT access_is_root_actor(u.id))
  THEN RAISE EXCEPTION 'secondary craft approval requires the bound active member' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END
$$;

-- source 0301_secondary_craft_quotation_approval 6
CREATE TRIGGER secondary_craft_revision_approver BEFORE INSERT ON digital_secondary_craft_quote_revisions
  FOR EACH ROW EXECUTE FUNCTION guard_secondary_craft_approver();

-- source 0301_secondary_craft_quotation_approval 7
CREATE TRIGGER secondary_craft_decision_approver BEFORE INSERT ON digital_secondary_craft_quote_decisions
  FOR EACH ROW EXECUTE FUNCTION guard_secondary_craft_approver();

-- source 0301_secondary_craft_quotation_approval 8
CREATE FUNCTION guard_secondary_craft_approval_notification() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM digital_production_notification_events e
    WHERE e.event_id=NEW.event_id AND e.event_kind='secondary_craft_approval'
    AND NOT EXISTS (SELECT 1 FROM digital_secondary_craft_quote_revisions r
      WHERE r.revision_id=e.todo_id AND r.submitted AND r.approver_id=NEW.recipient_id))
  THEN RAISE EXCEPTION 'secondary craft notification must target its recorded approver' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END
$$;

-- source 0301_secondary_craft_quotation_approval 9
CREATE TRIGGER secondary_craft_notification_scope BEFORE INSERT ON digital_production_notification_receipts
  FOR EACH ROW EXECUTE FUNCTION guard_secondary_craft_approval_notification();

-- source 0301_secondary_craft_quotation_approval 10
ALTER TABLE digital_quotation_versions ADD COLUMN secondary_craft_approvals jsonb
  CHECK (secondary_craft_approvals IS NULL OR jsonb_typeof(secondary_craft_approvals) = 'array');

-- source 0302_digital_order_number_identity 1
-- No historical numbering or business data backfill.
CREATE TABLE digital_order_number_settings (
  version integer PRIMARY KEY CHECK (version > 0),
  values_json jsonb NOT NULL,
  created_by uuid NOT NULL REFERENCES app_users(id),
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- source 0302_digital_order_number_identity 2
CREATE TRIGGER digital_order_number_settings_immutable BEFORE UPDATE OR DELETE ON digital_order_number_settings
 FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0302_digital_order_number_identity 3
CREATE TABLE digital_order_number_series (
  prefix text PRIMARY KEY,
  components jsonb NOT NULL,
  last_number bigint NOT NULL CHECK (last_number > 0)
);

-- source 0302_digital_order_number_identity 4
-- Store a single canonical number in the original source field. Only a draft
-- reserved for this flow can start without a number.
ALTER TABLE digital_production_sources
  ADD COLUMN workbench_generated_number boolean NOT NULL DEFAULT false,
  ADD COLUMN workbench_number_root_id uuid REFERENCES digital_production_sources(source_id),
  ALTER COLUMN design_style_no DROP NOT NULL,
  ADD CONSTRAINT digital_source_unassigned_number_only_on_reserved_draft
    CHECK (design_style_no IS NOT NULL OR (workbench_generated_number AND draft_reserved IS TRUE));

-- source 0302_digital_order_number_identity 5
ALTER TABLE digital_design_code_registry ADD COLUMN workbench_generated_number boolean NOT NULL DEFAULT false;

-- source 0302_digital_order_number_identity 6
-- A write-side key shared with the old identity writers. Even a transaction
-- using REPEATABLE READ cannot accept a claim based on a stale SELECT.
-- A null owner shields an old-format number without binding it to a new source.
CREATE TABLE digital_order_number_claims (
  code_key text PRIMARY KEY,
  source_id uuid UNIQUE REFERENCES digital_production_sources(source_id)
);

-- source 0302_digital_order_number_identity 7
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

-- source 0302_digital_order_number_identity 8
CREATE TRIGGER digital_order_number_series_guard BEFORE UPDATE OR DELETE ON digital_order_number_series
 FOR EACH ROW EXECUTE FUNCTION guard_digital_order_number_history();

-- source 0302_digital_order_number_identity 9
CREATE TRIGGER digital_order_number_claim_guard BEFORE UPDATE OR DELETE ON digital_order_number_claims
 FOR EACH ROW EXECUTE FUNCTION guard_digital_order_number_history();

-- source 0302_digital_order_number_identity 10
CREATE FUNCTION guard_digital_order_number_claim() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  claim_key text;
  claim_owner uuid;
BEGIN
  claim_key := translate(btrim(NEW.design_style_no),'ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz');
  IF TG_TABLE_NAME='digital_production_sources'
     AND coalesce((to_jsonb(NEW)->>'workbench_generated_number')::boolean,false)
     AND claim_key IS NOT NULL THEN
    RAISE EXCEPTION 'generated number must be bound to the reserved source' USING ERRCODE='23514';
  END IF;
  IF claim_key IS NULL OR claim_key !~ '^[a-z][a-z0-9-]*[0-9]{4}p(0[0-9]|1[0-2])-[0-9]{3,}$' THEN
    RETURN NEW;
  END IF;
  INSERT INTO digital_order_number_claims AS claims(code_key) VALUES (claim_key)
    ON CONFLICT (code_key) DO UPDATE SET source_id=claims.source_id
    RETURNING source_id INTO claim_owner;
  IF claim_owner IS NOT NULL AND
     (TG_TABLE_NAME='digital_production_sources' OR claim_owner IS DISTINCT FROM NEW.source_id) THEN
    RAISE EXCEPTION '该订单ID已绑定其他开发档案' USING ERRCODE='23505';
  END IF;
  RETURN NEW;
END;
$$;

-- source 0302_digital_order_number_identity 11
CREATE TRIGGER digital_source_order_number_claim BEFORE INSERT ON digital_production_sources
 FOR EACH ROW EXECUTE FUNCTION guard_digital_order_number_claim();

-- source 0302_digital_order_number_identity 12
CREATE TRIGGER digital_formal_order_number_claim BEFORE INSERT ON digital_production_orders
 FOR EACH ROW EXECUTE FUNCTION guard_digital_order_number_claim();

-- source 0302_digital_order_number_identity 13
-- Keep the existing immutability guard with exactly one new legal transition.
CREATE FUNCTION guard_digital_source_number_binding() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='UPDATE' AND OLD.workbench_generated_number AND OLD.draft_reserved IS TRUE
     AND OLD.design_style_no IS NULL AND NEW.design_style_no IS NOT NULL
     AND (to_jsonb(OLD)-'design_style_no')=(to_jsonb(NEW)-'design_style_no')
     AND EXISTS (SELECT 1 FROM digital_design_code_registry r
       WHERE r.source_id=OLD.source_id AND r.code=NEW.design_style_no AND r.workbench_generated_number)
     AND EXISTS (SELECT 1 FROM digital_order_number_claims c
       WHERE c.source_id=OLD.source_id
         AND c.code_key=translate(NEW.design_style_no,'ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz')) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'production identity is immutable' USING ERRCODE='55000';
END;
$$;

-- source 0302_digital_order_number_identity 14
DROP TRIGGER digital_source_identity_guard ON digital_production_sources;

-- source 0302_digital_order_number_identity 15
CREATE TRIGGER digital_source_identity_guard BEFORE UPDATE OR DELETE ON digital_production_sources
 FOR EACH ROW EXECUTE FUNCTION guard_digital_source_number_binding();

-- source 0303_workbench_preorder_publication 1
-- Procurement can take effect before formal SLA admission. Do not put that
-- event in the first development publication table used by the SLA clock.
CREATE TABLE digital_development_preorder_publications (
 source_id uuid PRIMARY KEY REFERENCES digital_production_sources(source_id),
 event_id uuid NOT NULL UNIQUE REFERENCES audit_events(id),
 business_time jsonb NOT NULL CHECK(jsonb_typeof(business_time)='object'),
 document_version integer NOT NULL CHECK(document_version>0),
 document jsonb NOT NULL CHECK(jsonb_typeof(document)='object'),
 recipient_id uuid NOT NULL REFERENCES app_users(id)
);

-- source 0303_workbench_preorder_publication 2
CREATE TRIGGER digital_development_preorder_publication_immutable
 BEFORE UPDATE OR DELETE OR TRUNCATE ON digital_development_preorder_publications
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0303_workbench_preorder_publication 3
CREATE OR REPLACE VIEW digital_development_source_lifecycle AS
 SELECT s.source_id, p.event_id AS first_event_id, p.business_time AS first_business_time,
  p.source_id IS NULL AND pre.source_id IS NULL AND o.source_id IS NULL AND (
   s.draft_reserved IS TRUE OR
   (s.draft_reserved IS NULL AND coalesce(d.status='draft',false) AND r.source_id IS NULL)
  ) AS is_draft
 FROM digital_production_sources s
 LEFT JOIN digital_development_documents d USING(source_id)
 LEFT JOIN digital_development_revision_sources r USING(source_id)
 LEFT JOIN digital_production_orders o USING(source_id)
 LEFT JOIN digital_development_first_publications p USING(source_id)
 LEFT JOIN digital_development_preorder_publications pre USING(source_id);

-- source 0303_workbench_preorder_publication 4
CREATE FUNCTION guard_workbench_preorder_publication() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS (
  SELECT 1 FROM digital_production_sources s
  JOIN digital_development_documents d USING(source_id)
  JOIN digital_development_source_lifecycle lifecycle USING(source_id)
  JOIN audit_events a ON a.id=NEW.event_id
  WHERE s.source_id=NEW.source_id AND s.workbench_generated_number AND s.design_style_no IS NOT NULL
   AND lifecycle.is_draft AND d.status='draft' AND d.version=NEW.document_version AND d.document=NEW.document
   AND d.document->'customerOrderDraft'->>'withOrder'='true' AND d.document->'customerOrderDraft'->>'stage'='preorder'
   AND d.document#>>'{customerOrderDraft,order,primaryMerchandiserId}'=NEW.recipient_id::text
   AND a.action='digital_development_preorder_published' AND a.entity_type='digital_production'
   AND a.entity_id=NEW.source_id::text AND a.after_state->'businessTime'=NEW.business_time
   AND a.xmin::text=(txid_current()%4294967296)::text
 ) THEN
  RAISE EXCEPTION 'preorder publication needs its current native document and event' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END;
$$;

-- source 0303_workbench_preorder_publication 5
CREATE TRIGGER workbench_preorder_publication_evidence
 BEFORE INSERT ON digital_development_preorder_publications
 FOR EACH ROW EXECUTE FUNCTION guard_workbench_preorder_publication();

-- source 0303_workbench_preorder_publication 6
CREATE FUNCTION guard_workbench_preorder_publication_handover() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS (
  SELECT 1 FROM digital_preparation_material_versions h
  WHERE h.resource_kind='source' AND h.resource_id=NEW.source_id AND h.kind='design_handover'
   AND h.scope_ref='whole' AND h.version=1 AND h.state='ready'
   AND h.body->>'sourceDocumentVersion'=NEW.document_version::text AND h.body->>'recipientId'=NEW.recipient_id::text
   AND h.body->'investmentScopeBasis'->>'preorder'='true'
   AND h.xmin::text=(txid_current()%4294967296)::text
 ) THEN
  RAISE EXCEPTION 'preorder publication requires its first native material handover' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END;
$$;

-- source 0303_workbench_preorder_publication 7
CREATE CONSTRAINT TRIGGER workbench_preorder_publication_handover
 AFTER INSERT ON digital_development_preorder_publications DEFERRABLE INITIALLY DEFERRED
 FOR EACH ROW EXECUTE FUNCTION guard_workbench_preorder_publication_handover();

-- source 0303_workbench_preorder_publication 9
-- Existing #1077 source records retain their path.
CREATE FUNCTION workbench_source_is_numbered_draft(target uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS(SELECT 1 FROM digital_production_sources s
  JOIN digital_development_source_lifecycle lifecycle USING(source_id)
  WHERE s.source_id=target AND s.workbench_generated_number AND lifecycle.is_draft);
$$;

-- source 0303_workbench_preorder_publication 10
CREATE FUNCTION guard_workbench_preorder_draft_evidence() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.resource_kind='source' AND workbench_source_is_numbered_draft(NEW.resource_id) THEN
  RAISE EXCEPTION 'numbered workbench source must be published before preparation' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END;
$$;

-- source 0303_workbench_preorder_publication 11
CREATE TRIGGER workbench_preorder_draft_evidence
 BEFORE INSERT ON digital_preparation_material_versions
 FOR EACH ROW EXECUTE FUNCTION guard_workbench_preorder_draft_evidence();

-- source 0303_workbench_preorder_publication 12
CREATE FUNCTION guard_workbench_draft_task() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.source_id IS NOT NULL AND workbench_source_is_numbered_draft(NEW.source_id) THEN
  RAISE EXCEPTION 'numbered workbench source must be published before task creation' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END;
$$;

-- source 0303_workbench_preorder_publication 13
CREATE TRIGGER workbench_draft_task
 BEFORE INSERT ON digital_production_task_access FOR EACH ROW EXECUTE FUNCTION guard_workbench_draft_task();

-- source 0304_development_draft_discard 1
-- A discarded draft is only hidden; the original identity, document, file links
-- and number registry remain. This is not whole-order or native child deletion.
CREATE TABLE digital_development_draft_discards (
 source_id uuid PRIMARY KEY REFERENCES digital_production_sources(source_id),
 actor_id uuid NOT NULL REFERENCES app_users(id),
 draft_version integer NOT NULL CHECK(draft_version>=0),
 audit_event_id uuid NOT NULL UNIQUE REFERENCES audit_events(id),
 discarded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- source 0304_development_draft_discard 2
CREATE TRIGGER development_draft_discard_immutable
 BEFORE UPDATE OR DELETE OR TRUNCATE ON digital_development_draft_discards
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0304_development_draft_discard 3
CREATE OR REPLACE FUNCTION digital_whole_order_active(kind text,id uuid) RETURNS boolean
LANGUAGE sql STABLE AS $$
 SELECT NOT EXISTS(SELECT 1 FROM digital_whole_order_deleted_objects d WHERE d.object_kind=kind AND d.object_id=id)
  AND (kind<>'source' OR NOT EXISTS(SELECT 1 FROM digital_development_draft_discards d WHERE d.source_id=id))
$$;

-- source 0304_development_draft_discard 4
CREATE FUNCTION digital_development_draft_discardable(target uuid, owner_id uuid, expected_version integer) RETURNS boolean
LANGUAGE sql STABLE AS $$
 SELECT EXISTS(
  SELECT 1 FROM digital_production_sources s JOIN digital_development_source_lifecycle l USING(source_id)
  LEFT JOIN digital_development_documents d USING(source_id)
  WHERE s.source_id=target AND s.created_by=owner_id AND l.is_draft AND digital_whole_order_active('source',target)
   AND (d.source_id IS NULL OR d.status='draft' AND d.published_at IS NULL AND d.task_id IS NULL)
   AND COALESCE(d.version,0)=expected_version
 ) AND NOT EXISTS(SELECT 1 FROM digital_development_revision_sources WHERE source_id=target OR parent_source_id=target OR root_source_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_development_rounds WHERE source_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_development_pattern_links WHERE source_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_development_route_facts WHERE source_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_development_execution_facts WHERE source_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_development_material_events WHERE source_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_development_technical_enrollments WHERE source_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_production_task_access WHERE source_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_preparation_material_versions WHERE resource_kind='source' AND resource_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_preparation_rule_adoptions WHERE resource_kind='source' AND resource_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_quotation_documents WHERE source_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_order_time_subjects WHERE source_id=target AND effective)
 AND NOT EXISTS(SELECT 1 FROM digital_order_time_requests WHERE source_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_short_lead_requests WHERE source_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_order_time_plan_versions WHERE source_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_timeline_adoptions WHERE source_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_development_sla_plans WHERE source_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_production_resource_lifecycle WHERE resource_kind='source' AND resource_id=target)
 AND NOT EXISTS(SELECT 1 FROM audit_events WHERE entity_type='digital_development_handover' AND entity_id=target::text
  AND action IN ('design_sample_handed_over','design_electronic_documents_shared'))
$$;

-- source 0304_development_draft_discard 5
CREATE FUNCTION guard_development_draft_discard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM source_id FROM digital_production_sources WHERE source_id=NEW.source_id FOR UPDATE;
 IF NOT digital_development_draft_discardable(NEW.source_id,NEW.actor_id,NEW.draft_version)
  OR NOT EXISTS(SELECT 1 FROM audit_events e WHERE e.id=NEW.audit_event_id
   AND e.actor_id=NEW.actor_id AND e.entity_id=NEW.source_id::text AND e.entity_type='digital_production'
   AND e.action='digital_development_draft_discarded' AND e.before_state->>'version'=NEW.draft_version::text
   AND e.xmin::text=(txid_current()%4294967296)::text)
 THEN RAISE EXCEPTION 'draft discard requires a current owned draft and its exact audit' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END;
$$;

-- source 0304_development_draft_discard 6
CREATE TRIGGER development_draft_discard_evidence BEFORE INSERT ON digital_development_draft_discards
 FOR EACH ROW EXECUTE FUNCTION guard_development_draft_discard();

-- source 0305_secondary_craft_decision_authority 1
-- Keep every decision bound to the original submitted revision. Its actual
-- decision maker can now differ from the notification recipient.
ALTER TABLE digital_secondary_craft_quote_decisions ADD COLUMN approval_authority text
  CHECK (approval_authority IN ('root_superuser','bound_wu_yunfeng'));

-- source 0305_secondary_craft_decision_authority 2
DO $$
DECLARE prior_fk name;
BEGIN
  SELECT conname INTO STRICT prior_fk FROM pg_constraint
    WHERE conrelid='digital_secondary_craft_quote_decisions'::regclass
      AND confrelid='digital_secondary_craft_quote_revisions'::regclass AND contype='f';
  EXECUTE format('ALTER TABLE digital_secondary_craft_quote_decisions DROP CONSTRAINT %I',prior_fk);
END $$;

-- source 0305_secondary_craft_decision_authority 3
ALTER TABLE digital_secondary_craft_quote_decisions
  ADD CONSTRAINT secondary_craft_decision_revision_fk FOREIGN KEY (quote_id,row_id,revision)
    REFERENCES digital_secondary_craft_quote_revisions(quote_id,row_id,revision),
  ADD CONSTRAINT secondary_craft_decision_actor_fk FOREIGN KEY (actor_id) REFERENCES app_users(id);

-- source 0305_secondary_craft_decision_authority 4
CREATE OR REPLACE FUNCTION guard_secondary_craft_approver() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE approver uuid;
DECLARE recipient uuid;
DECLARE canonical_root uuid;
BEGIN
  IF TG_TABLE_NAME='digital_secondary_craft_quote_revisions' AND NOT (to_jsonb(NEW)->>'submitted')::boolean THEN RETURN NEW; END IF;
  approver:=coalesce(to_jsonb(NEW)->>'approver_id',to_jsonb(NEW)->>'actor_id')::uuid;
  PERFORM pg_advisory_xact_lock_shared(hashtext('dx_rework:owner_group_guard'));
  IF TG_TABLE_NAME='digital_secondary_craft_quote_decisions' THEN
    SELECT r.approver_id INTO recipient FROM digital_secondary_craft_quote_revisions r
      WHERE (r.quote_id,r.row_id,r.revision)=(NEW.quote_id,NEW.row_id,NEW.revision) AND r.submitted;
    IF recipient IS NULL THEN
      RAISE EXCEPTION 'secondary craft approval requires the submitted revision' USING ERRCODE='23514';
    END IF;
  END IF;

  IF access_is_root_actor(approver) AND EXISTS (SELECT 1 FROM app_users u WHERE u.id=approver AND NOT u.manual_access_disabled) THEN
    IF TG_TABLE_NAME='digital_secondary_craft_quote_decisions' THEN NEW.approval_authority:='root_superuser'; END IF;
    RETURN NEW;
  END IF;

  SELECT user_id INTO canonical_root FROM owner_bootstrap_consumptions WHERE singleton;
  IF (TG_TABLE_NAME='digital_secondary_craft_quote_decisions' AND recipient<>approver AND recipient IS DISTINCT FROM canonical_root)
    OR NOT EXISTS (SELECT 1 FROM business_module_owner_bindings b
      JOIN app_users u ON u.id=b.user_id AND u.enabled AND NOT u.manual_access_disabled
      JOIN access_security_policy p ON p.policy_key='primary'
      JOIN identity_mappings i ON i.user_id=u.id AND i.provider='dingtalk' AND i.corp_id=p.dingtalk_corp_id AND i.active AND i.employed
      JOIN user_role_assignments a ON a.user_id=u.id AND a.role_code='owner_group' AND a.revoked_at IS NULL
      JOIN business_roles r ON r.role_code=a.role_code AND r.enabled
      WHERE b.member_key='wu_yunfeng' AND u.id=approver AND NOT access_is_root_actor(u.id))
  THEN RAISE EXCEPTION 'secondary craft approval requires the bound active member or Root' USING ERRCODE='23514';
  END IF;
  IF TG_TABLE_NAME='digital_secondary_craft_quote_decisions' THEN NEW.approval_authority:='bound_wu_yunfeng'; END IF;
  RETURN NEW;
END
$$;

-- source 0306_development_revision_comment_adoptions 1
-- An ordinary workbench note is not a customer approval or an explicit rejection.
ALTER TABLE digital_development_final_comments
  DROP CONSTRAINT digital_development_final_comments_decision_check,
  ADD CONSTRAINT digital_development_final_comments_decision_check
    CHECK (decision IN ('approved','changes_required') OR (NOT is_final AND decision='noted'));

-- source 0306_development_revision_comment_adoptions 2
-- Store the original reference without adding it to the revision's file list.
CREATE TABLE digital_development_revision_comment_adoptions (
  source_id uuid NOT NULL REFERENCES digital_production_sources(source_id),
  round_number integer NOT NULL CHECK (round_number>0),
  based_on_source_id uuid NOT NULL,
  based_on_round integer NOT NULL CHECK (based_on_round>0),
  based_on_scope text NOT NULL,
  comment_id uuid NOT NULL UNIQUE,
  comment_version integer NOT NULL CHECK (comment_version>0),
  adopted_by uuid NOT NULL REFERENCES app_users(id),
  PRIMARY KEY (source_id,round_number),
  FOREIGN KEY (comment_id,based_on_source_id,based_on_round,based_on_scope,comment_version)
    REFERENCES digital_development_final_comments(comment_id,source_id,round_number,scope_ref,version),
  CHECK (source_id<>based_on_source_id OR round_number>based_on_round)
);

-- source 0306_development_revision_comment_adoptions 3
CREATE TRIGGER digital_development_revision_comment_adoptions_immutable
  BEFORE UPDATE OR DELETE ON digital_development_revision_comment_adoptions
  FOR EACH ROW EXECUTE FUNCTION reject_operation_event_mutation();

-- source 0306_development_revision_comment_adoptions 4
-- Only native formal creation can opt in to the four-receipt milestone. An
-- existing order and its previous milestone are not converted by installing it.
CREATE TABLE digital_development_formal_handover_enrollments (
  production_order_id uuid PRIMARY KEY REFERENCES digital_production_orders(production_order_id),
  source_id uuid NOT NULL REFERENCES digital_production_sources(source_id),
  creation_event_id uuid NOT NULL REFERENCES audit_events(id)
);

-- source 0306_development_revision_comment_adoptions 5
CREATE TRIGGER digital_development_formal_handover_enrollments_immutable
  BEFORE UPDATE OR DELETE ON digital_development_formal_handover_enrollments
  FOR EACH ROW EXECUTE FUNCTION reject_operation_event_mutation();

-- source 0307_craft_quality_quantity_scope 1
-- Existing QC rows never acquire implied quantities. New explicit piece scopes
-- stay on the original immutable QC row, bound to the actual original return.
ALTER TABLE digital_factory_qc ADD COLUMN quantity_scope jsonb;

-- source 0307_craft_quality_quantity_scope 2
CREATE FUNCTION guard_native_craft_quality_quantity_scope() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  checked numeric;
  qualified numeric;
  problem numeric;
  actual numeric;
  already_checked numeric;
  matching_lines integer;
BEGIN
  PERFORM 1 FROM digital_factory_routes WHERE preparation_id=NEW.preparation_id FOR UPDATE;
  IF NEW.quantity_scope IS NULL THEN
    IF EXISTS (SELECT 1 FROM digital_factory_qc prior
      WHERE prior.preparation_id=NEW.preparation_id AND prior.return_fact_id=NEW.return_fact_id
        AND prior.line_id=NEW.line_id AND prior.quantity_scope IS NOT NULL) THEN
      RAISE EXCEPTION 'counted craft checks require exact quantities' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END IF;
  IF jsonb_typeof(NEW.quantity_scope) IS DISTINCT FROM 'object'
    OR NEW.quantity_scope->>'unit' IS DISTINCT FROM '片'
    OR jsonb_typeof(NEW.quantity_scope->'inspectedQuantity') IS DISTINCT FROM 'number'
    OR jsonb_typeof(NEW.quantity_scope->'qualifiedQuantity') IS DISTINCT FROM 'number'
    OR jsonb_typeof(NEW.quantity_scope->'problemQuantity') IS DISTINCT FROM 'number' THEN
    RAISE EXCEPTION 'invalid counted craft check format' USING ERRCODE='23514';
  END IF;
  checked := (NEW.quantity_scope->>'inspectedQuantity')::numeric;
  qualified := (NEW.quantity_scope->>'qualifiedQuantity')::numeric;
  problem := (NEW.quantity_scope->>'problemQuantity')::numeric;
  SELECT count(*), max((line.value->>'quantity')::numeric) INTO matching_lines,actual
    FROM digital_factory_routes route
    JOIN digital_production_po_lines po ON po.production_order_id=route.production_order_id AND po.line_id=NEW.line_id
    JOIN digital_factory_facts received ON received.preparation_id=route.preparation_id
      AND received.fact_id=NEW.return_fact_id AND received.kind='工艺回仓'
    JOIN digital_factory_facts outgoing ON outgoing.preparation_id=route.preparation_id
      AND outgoing.fact_id::text=received.payload->>'sendFactId' AND outgoing.kind='工艺发出'
      AND outgoing.payload->>'stepRef'=received.payload->>'stepRef'
      AND outgoing.payload#>>'{warehouseMotion,factoryId}'=received.payload#>>'{warehouseMotion,factoryId}'
    CROSS JOIN LATERAL jsonb_array_elements(
      CASE WHEN jsonb_typeof(received.payload->'lines')='array' THEN received.payload->'lines' ELSE '[]'::jsonb END
    ) line(value)
    WHERE route.preparation_id=NEW.preparation_id AND route.route_schema_version=2
      AND line.value->>'lineId'=NEW.line_id::text AND jsonb_typeof(line.value->'quantity')='number';
  IF matching_lines<>1 OR actual IS NULL OR actual<>trunc(actual) OR checked<1 OR checked>actual OR checked>10000000 OR qualified<0 OR problem<0
    OR checked<>trunc(checked) OR qualified<>trunc(qualified) OR problem<>trunc(problem)
    OR qualified+problem<>checked OR (NEW.result='需处理') IS DISTINCT FROM (problem>0) THEN
    RAISE EXCEPTION 'counted craft check exceeds original return scope' USING ERRCODE='23514';
  END IF;
  -- Independent checks consume only the uninspected balance. Reinspection is
  -- a replacement of a single scope, separately verified by its own trigger.
  IF to_jsonb(NEW)->>'supersedes_check_id' IS NULL THEN
    SELECT coalesce(sum((prior.quantity_scope->>'inspectedQuantity')::numeric),0) INTO already_checked
      FROM digital_factory_qc prior WHERE prior.preparation_id=NEW.preparation_id AND prior.return_fact_id=NEW.return_fact_id
        AND prior.line_id=NEW.line_id AND prior.quantity_scope IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM digital_factory_qc replaced WHERE to_jsonb(replaced)->>'supersedes_check_id'=prior.check_id::text);
    IF already_checked+checked>actual THEN
      RAISE EXCEPTION 'counted craft check exceeds uninspected return balance' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

-- source 0307_craft_quality_quantity_scope 3
CREATE TRIGGER digital_factory_qc_native_quantity_scope
  BEFORE INSERT ON digital_factory_qc
  FOR EACH ROW EXECUTE FUNCTION guard_native_craft_quality_quantity_scope();

-- source 0308_rework_original_craft_quality_source 1
-- Source link on the original rework record, not a second rework ledger.
-- Earlier garment and independent rework records retain their original input.
ALTER TABLE rework_orders
  ADD COLUMN source_craft_qc_check_id uuid REFERENCES digital_factory_qc(check_id),
  ADD COLUMN craft_rework_execution text,
  ADD CONSTRAINT rework_original_craft_source_shape CHECK (
    (source_craft_qc_check_id IS NULL AND craft_rework_execution IS NULL)
    OR (source_craft_qc_check_id IS NOT NULL AND source_receiving_batch_id IS NULL
      AND rework_kind='qc_rework' AND craft_rework_execution IS NOT NULL
      AND craft_rework_execution IN ('internal','factory')
      AND rework_quantity IS NOT NULL AND rework_quantity>0)
  );

-- source 0308_rework_original_craft_quality_source 2
CREATE UNIQUE INDEX rework_current_craft_qc_source_idx
  ON rework_orders(source_craft_qc_check_id)
  WHERE source_craft_qc_check_id IS NOT NULL AND status NOT IN ('cancelled','deleted');

-- source 0308_rework_original_craft_quality_source 3
CREATE FUNCTION guard_rework_original_craft_quality_source() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  source_check digital_factory_qc%ROWTYPE;
  source_factory text;
BEGIN
  IF TG_OP='UPDATE' AND (NEW.source_craft_qc_check_id IS DISTINCT FROM OLD.source_craft_qc_check_id
    OR NEW.craft_rework_execution IS DISTINCT FROM OLD.craft_rework_execution) THEN
    RAISE EXCEPTION 'original craft rework source and execution kind cannot be replaced' USING ERRCODE='55000';
  END IF;
  IF NEW.source_craft_qc_check_id IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT * INTO source_check FROM digital_factory_qc WHERE check_id=NEW.source_craft_qc_check_id;
  IF NOT FOUND OR source_check.result<>'需处理' OR source_check.quantity_scope IS NULL
    OR NEW.rework_quantity>(source_check.quantity_scope->>'problemQuantity')::numeric THEN
    RAISE EXCEPTION 'rework quantity exceeds current craft problem scope' USING ERRCODE='23514';
  END IF;
  IF TG_OP='UPDATE' AND NEW.style_no IS DISTINCT FROM OLD.style_no THEN
    RAISE EXCEPTION 'the original craft issue style cannot be replaced' USING ERRCODE='55000';
  END IF;
  IF NEW.craft_rework_execution='factory' THEN
    SELECT f.payload#>>'{warehouseMotion,factoryId}' INTO source_factory FROM digital_factory_facts f
      WHERE f.preparation_id=source_check.preparation_id AND f.fact_id=source_check.return_fact_id AND f.kind='工艺回仓';
    IF source_factory IS NULL OR NEW.processing_factory_type IS DISTINCT FROM 'supplier'
      OR NEW.processing_factory_supplier_id::text IS DISTINCT FROM source_factory THEN
      RAISE EXCEPTION 'external craft repair must use the actual original factory' USING ERRCODE='23514';
    END IF;
  ELSIF NEW.processing_factory_type IS DISTINCT FROM 'own_factory' THEN
    RAISE EXCEPTION 'internal craft repair must use the original own-factory execution' USING ERRCODE='23514';
  END IF;
  IF (TG_OP='INSERT' OR (OLD.status='draft' AND NEW.status NOT IN ('draft','cancelled','deleted'))) THEN
    IF TG_OP='UPDATE' AND current_setting('dx_rework.craft_rework_check_id',true) IS DISTINCT FROM source_check.check_id::text THEN
      RAISE EXCEPTION 'craft rework submission requires current original QC verification' USING ERRCODE='55000';
    END IF;
    IF EXISTS (SELECT 1 FROM digital_factory_qc q
      WHERE q.preparation_id=source_check.preparation_id AND q.return_fact_id=source_check.return_fact_id
        AND q.line_id=source_check.line_id AND to_jsonb(q)->>'supersedes_check_id'=source_check.check_id::text) THEN
      RAISE EXCEPTION 'original craft check is no longer current' USING ERRCODE='55000';
    END IF;
    IF EXISTS (SELECT 1 FROM digital_factory_facts f JOIN rework_orders prior
      ON f.payload#>>'{warehouseMotion,reworkId}'=prior.rework_order_id::text
      WHERE f.preparation_id=source_check.preparation_id AND f.kind='工艺发出'
        AND prior.source_craft_qc_check_id=source_check.check_id AND prior.rework_order_id<>NEW.rework_order_id) THEN
      RAISE EXCEPTION 'the actual previous craft rework movement still occupies this source' USING ERRCODE='55000';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

-- source 0308_rework_original_craft_quality_source 4
CREATE FUNCTION craft_rework_has_original_report(source_id uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (
    SELECT 1 FROM digital_factory_qc q JOIN attachments a
      ON a.attachment_id=ANY(q.attachment_ids) AND a.entity_type='digital_factory_qc' AND a.entity_id=q.check_id::text
    WHERE q.check_id=source_id AND q.quantity_scope IS NOT NULL AND q.result='需处理'
      AND a.status='ready' AND a.mime_type IN ('image/jpeg','image/png','image/webp')
  )
$$;

-- source 0308_rework_original_craft_quality_source 5
-- A linked craft report remains attached to the original immutable QC. The
-- old image rule and the in-house finishing exception stay as before.
CREATE OR REPLACE FUNCTION guard_rework_submission_requires_image() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status='draft' AND NEW.status='pending_process_configuration'
     AND NEW.rework_kind='qc_rework'
     AND NOT craft_rework_has_original_report(NEW.source_craft_qc_check_id)
     AND NOT EXISTS (
       SELECT 1 FROM attachments attachment WHERE attachment.entity_type='rework_order'
         AND attachment.entity_id=NEW.rework_order_id::text AND attachment.status='ready'
         AND attachment.mime_type IN ('image/jpeg','image/png','image/webp')
     )
  THEN
    RAISE EXCEPTION 'N01 submission requires at least one ready rework image' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;

-- source 0308_rework_original_craft_quality_source 6
CREATE TRIGGER rework_original_craft_quality_source_insert
  BEFORE INSERT ON rework_orders
  FOR EACH ROW WHEN (NEW.source_craft_qc_check_id IS NOT NULL OR NEW.craft_rework_execution IS NOT NULL)
  EXECUTE FUNCTION guard_rework_original_craft_quality_source();

-- source 0308_rework_original_craft_quality_source 7
CREATE TRIGGER rework_original_craft_quality_source_update
  BEFORE UPDATE ON rework_orders
  FOR EACH ROW WHEN (NEW.source_craft_qc_check_id IS NOT NULL OR OLD.source_craft_qc_check_id IS NOT NULL)
  EXECUTE FUNCTION guard_rework_original_craft_quality_source();

-- source 0308_rework_original_craft_quality_source 8
CREATE FUNCTION rework_original_quantity_bound(target_order_id uuid)
RETURNS TABLE(quantity numeric,unit text)
LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN orders.source_craft_qc_check_id IS NOT NULL THEN
    least(coalesce((check_row.quantity_scope->>'problemQuantity')::numeric,0), orders.rework_quantity)
    ELSE rework_source_receiving_actual_quantity(orders.rework_order_id) END,
    CASE WHEN orders.source_craft_qc_check_id IS NOT NULL THEN '片' ELSE '件' END
  FROM rework_orders orders
  LEFT JOIN digital_factory_qc check_row ON check_row.check_id=orders.source_craft_qc_check_id
  WHERE orders.rework_order_id=target_order_id AND orders.status<>'deleted'
$$;

-- source 0308_rework_original_craft_quality_source 9
-- Keep the receiving guard for its existing paths. An independent craft uses
-- the same order quantity as N05/N06 for reports and their effective revisions.
CREATE OR REPLACE FUNCTION guard_rework_source_receiving_quantity_ceiling()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  target_order_id uuid;
  submitted_quantity numeric;
  receiving_ceiling numeric;
  target_item_id uuid;
  independent_craft boolean;
  source_ceiling numeric;
  source_unit text;
  is_digital boolean;
BEGIN
  CASE TG_TABLE_NAME
    WHEN 'rework_process_configuration_items' THEN
      SELECT configuration.rework_order_id INTO target_order_id
      FROM rework_process_configurations configuration
      WHERE configuration.configuration_id = NEW.configuration_id;
      submitted_quantity := NEW.planned_quantity;
    WHEN 'rework_process_quantity_adjustments' THEN
      target_order_id := NEW.rework_order_id;
      submitted_quantity := NEW.requested_planned_quantity;
    WHEN 'rework_work_reports' THEN
      target_order_id := NEW.rework_order_id;
      target_item_id := NEW.configuration_item_id;
      submitted_quantity := NEW.actual_quantity;
    WHEN 'rework_work_report_quantity_revisions' THEN
      target_order_id := NEW.rework_order_id;
      target_item_id := NEW.configuration_item_id;
      submitted_quantity := NEW.effective_quantity;
    WHEN 'rework_tail_inspection_reports' THEN
      target_order_id := NEW.rework_order_id;
      submitted_quantity := NEW.returned_quantity;
    WHEN 'rework_tail_completion_quantities' THEN
      SELECT confirmation.rework_order_id INTO target_order_id
      FROM rework_tail_completion_confirmations confirmation
      WHERE confirmation.confirmation_id = NEW.confirmation_id;
      target_item_id := NEW.configuration_item_id;
      submitted_quantity := greatest(
        NEW.worker_reported_quantity,
        NEW.tail_reported_quantity,
        NEW.final_confirmed_quantity
      );
    ELSE
      RAISE EXCEPTION 'unsupported receiving quantity ceiling table: %', TG_TABLE_NAME;
  END CASE;

  SELECT ro.source_craft_qc_check_id IS NOT NULL OR ro.source_garment_qc_event_id IS NOT NULL
  INTO is_digital FROM rework_orders ro WHERE ro.rework_order_id=target_order_id;
  IF is_digital THEN
  SELECT bound.quantity,bound.unit INTO source_ceiling,source_unit FROM rework_original_quantity_bound(target_order_id) bound;
  IF source_ceiling IS NOT NULL AND submitted_quantity>source_ceiling THEN
    IF source_unit='片' THEN
      RAISE EXCEPTION 'rework quantity exceeds source craft issue quantity ceiling %',source_ceiling USING ERRCODE='23514';
    END IF;
    RAISE EXCEPTION 'rework quantity exceeds source receiving actual quantity ceiling %',source_ceiling USING ERRCODE='23514';
  END IF;
  RETURN NEW;
  END IF;
  IF TG_TABLE_NAME='rework_process_configuration_items' THEN
    IF NEW.special_process_type='other_craft' THEN RETURN NEW; END IF;
  END IF;
  SELECT item.special_process_type = 'other_craft' INTO independent_craft
  FROM rework_process_configuration_items item
  WHERE item.configuration_item_id = target_item_id;
  IF independent_craft THEN
    receiving_ceiling := rework_craft_quantity_ceiling(target_order_id);
    IF submitted_quantity > receiving_ceiling THEN
      RAISE EXCEPTION 'custom craft quantity exceeds rework order quantity ceiling %', receiving_ceiling
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;

  receiving_ceiling := rework_source_receiving_actual_quantity(target_order_id);
  IF receiving_ceiling IS NOT NULL AND submitted_quantity > receiving_ceiling THEN
    RAISE EXCEPTION 'rework quantity exceeds source receiving actual quantity ceiling %', receiving_ceiling
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

-- source 0309_original_external_craft_configuration 1
-- Original N02 configuration, with an actual non-worker process for the
-- pure external branch. Legacy worker and inspection rows cannot opt in.
ALTER TABLE rework_process_configuration_items
  DROP CONSTRAINT rework_process_configuration_items_execution_kind_check,
  ADD CONSTRAINT rework_process_configuration_items_execution_kind_check
    CHECK (execution_kind IN ('worker','tail_inspection','external_craft')),
  ADD CONSTRAINT rework_external_craft_non_worker_item
    CHECK (execution_kind<>'external_craft' OR
      (source='custom' AND pricing_unit='piece' AND unit_price IS NULL AND special_process_type IS NULL));

-- source 0309_original_external_craft_configuration 2
ALTER TABLE rework_process_configuration_items
  DROP CONSTRAINT rework_process_item_unit_price_required_check,
  ADD CONSTRAINT rework_process_item_unit_price_required_check
    CHECK (CASE WHEN execution_kind='external_craft' THEN unit_price IS NULL
      ELSE unit_price IS NOT NULL AND unit_price>=0.001 AND unit_price=trunc(unit_price,3) END) NOT VALID;

-- source 0309_original_external_craft_configuration 3
CREATE FUNCTION original_external_craft_configuration_matches(oid uuid,cid uuid)
RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS(
    SELECT 1 FROM rework_orders orders
    JOIN rework_process_configurations config ON config.rework_order_id=orders.rework_order_id
    JOIN rework_process_configuration_items item ON item.configuration_id=config.configuration_id
    WHERE orders.rework_order_id=oid AND config.configuration_id=cid
      AND orders.craft_rework_execution='factory' AND orders.source_craft_qc_check_id IS NOT NULL
      AND orders.status='pending_process_configuration' AND NOT orders.tail_inspection_required
      AND config.configuration_kind='initial' AND NOT config.worker_preassignment_required
      AND config.unified_execution_required AND item.execution_kind='external_craft'
      AND item.planned_quantity=orders.rework_quantity
      AND NOT EXISTS(SELECT 1 FROM rework_process_configuration_items sibling
        WHERE sibling.configuration_id=cid AND sibling.configuration_item_id<>item.configuration_item_id)
  )
$$;

-- source 0309_original_external_craft_configuration 4
-- Extend only exact original transition anchors. Normal N02/N03, approvals
-- and all role/audit checks outside the new source mode remain byte-for-byte.
DO $migration$
DECLARE
  original_guard text;
  original_anchor constant text := 'IF OLD.status=''draft'' AND NEW.status=''pending_ie_review'' THEN';
  external_path constant text := $path$IF OLD.status='draft' AND NEW.status='approved'
      AND NEW.submitted_at IS NOT NULL AND NEW.reviewed_at IS NOT NULL AND NEW.reviewed_by=NEW.created_by
      AND original_external_craft_configuration_matches(NEW.rework_order_id,NEW.configuration_id) THEN
      expected_action := 'rework.process_configuration.external_activate';
      expected_capability := 'process:configure';
    ELSIF OLD.status='draft' AND NEW.status='pending_ie_review' THEN$path$;
BEGIN
  SELECT p.prosrc INTO original_guard FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname=current_schema() AND p.proname='guard_rework_process_configuration_write';
  IF original_guard IS NULL OR (length(original_guard)-length(replace(original_guard,original_anchor,'')))<>length(original_anchor) THEN
    RAISE EXCEPTION 'unexpected original process configuration transition guard';
  END IF;
  EXECUTE format('CREATE OR REPLACE FUNCTION guard_rework_process_configuration_write() RETURNS trigger LANGUAGE plpgsql AS %L',
    replace(original_guard,original_anchor,external_path));
END $migration$;

-- source 0309_original_external_craft_configuration 5
DO $migration$
DECLARE
  original_guard text;
  original_anchor constant text := 'ELSIF OLD.status=''pending_process_configuration'' AND NEW.status=''draft'' THEN';
  external_path constant text := $path$ELSIF OLD.status='pending_process_configuration' AND NEW.status='in_progress'
      AND OLD.craft_rework_execution='factory' AND OLD.source_craft_qc_check_id IS NOT NULL
      AND (to_jsonb(NEW)-ARRAY['status','updated_at','updated_by','version'])=(to_jsonb(OLD)-ARRAY['status','updated_at','updated_by','version'])
      AND EXISTS(SELECT 1 FROM rework_process_configurations configuration
        WHERE configuration.rework_order_id=NEW.rework_order_id AND configuration.status='approved'
          AND original_external_craft_configuration_matches(NEW.rework_order_id,configuration.configuration_id)) THEN
      expected_action:='rework.process_configuration.external_activate'; expected_capability:='process:configure';
      ELSIF OLD.status='pending_process_configuration' AND NEW.status='draft' THEN$path$;
BEGIN
  SELECT p.prosrc INTO original_guard FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname=current_schema() AND p.proname='guard_rework_order_write';
  IF original_guard IS NULL OR (length(original_guard)-length(replace(original_guard,original_anchor,'')))<>length(original_anchor) THEN
    RAISE EXCEPTION 'unexpected original rework order transition guard';
  END IF;
  EXECUTE format('CREATE OR REPLACE FUNCTION guard_rework_order_write() RETURNS trigger LANGUAGE plpgsql AS %L',
    replace(original_guard,original_anchor,external_path));
END $migration$;

-- source 0309_original_external_craft_configuration 6
CREATE FUNCTION guard_original_external_craft_worker_task() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS(SELECT 1 FROM rework_process_configuration_items item
    WHERE item.configuration_item_id=NEW.configuration_item_id AND item.execution_kind='external_craft') THEN
    RAISE EXCEPTION 'external craft execution cannot create a worker task' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;

-- source 0309_original_external_craft_configuration 7
CREATE TRIGGER rework_external_craft_worker_task_guard
  BEFORE INSERT ON rework_work_tasks FOR EACH ROW EXECUTE FUNCTION guard_original_external_craft_worker_task();

-- source 0309_original_external_craft_configuration 8
CREATE FUNCTION guard_original_external_craft_item() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS(SELECT 1 FROM rework_process_configurations c JOIN rework_orders r USING(rework_order_id)
    WHERE c.configuration_id=NEW.configuration_id AND c.status='draft' AND c.configuration_kind='initial'
      AND NOT c.worker_preassignment_required AND c.unified_execution_required AND r.craft_rework_execution='factory'
      AND r.status='pending_process_configuration' AND NOT r.tail_inspection_required AND r.rework_quantity=NEW.planned_quantity) THEN
    RAISE EXCEPTION 'external configuration item requires the original pure-factory source' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;

-- source 0309_original_external_craft_configuration 9
CREATE TRIGGER rework_external_craft_item_guard
  BEFORE INSERT ON rework_process_configuration_items FOR EACH ROW WHEN (NEW.execution_kind='external_craft')
  EXECUTE FUNCTION guard_original_external_craft_item();

-- source 0310_original_external_craft_final_quantity 1
-- Use the existing execution and final quantity audit. Do not create fake
-- worker/tail quantity lines or a second set of confirmation versions.
CREATE FUNCTION original_external_craft_return_snapshot_matches(target_id uuid, proof jsonb)
RETURNS boolean LANGUAGE sql STABLE AS $$
  WITH scope AS (
    SELECT r.rework_quantity, r.source_craft_qc_check_id, q.preparation_id, q.line_id,
      original.fact_id AS original_return_id, original.payload->>'stepRef' AS step_ref,
      r.processing_factory_supplier_id::text AS factory_id
    FROM rework_orders r
    JOIN digital_factory_qc q ON q.check_id=r.source_craft_qc_check_id AND q.result='需处理'
    JOIN digital_factory_facts original ON original.preparation_id=q.preparation_id
      AND original.fact_id=q.return_fact_id AND original.kind='工艺回仓'
    JOIN rework_process_configurations c ON c.rework_order_id=r.rework_order_id AND c.status='approved'
    JOIN rework_process_configuration_items item ON item.configuration_id=c.configuration_id
      AND item.execution_kind='external_craft' AND item.planned_quantity=r.rework_quantity
    WHERE r.rework_order_id=target_id AND r.craft_rework_execution='factory'
      AND NOT r.tail_inspection_required AND r.rework_quantity>0
      AND q.quantity_scope->>'unit'='片' AND r.rework_quantity<=(q.quantity_scope->>'problemQuantity')::numeric
      AND original.payload#>>'{warehouseMotion,factoryId}'=r.processing_factory_supplier_id::text
      AND NOT EXISTS(SELECT 1 FROM rework_process_configuration_items sibling
        WHERE sibling.configuration_id=c.configuration_id AND sibling.configuration_item_id<>item.configuration_item_id)
  ), motion AS (
    SELECT f.*, CASE WHEN jsonb_typeof(f.payload#>'{lines,0,quantity}')='number'
      THEN (f.payload#>>'{lines,0,quantity}')::numeric END AS quantity,
      (f.payload->>'stepRef'=s.step_ref AND f.payload#>>'{warehouseMotion,factoryId}'=s.factory_id
        AND f.payload#>>'{warehouseMotion,checkId}'=s.source_craft_qc_check_id::text
        AND CASE WHEN jsonb_typeof(f.payload->'lines')='array' THEN jsonb_array_length(f.payload->'lines')=1 ELSE false END
        AND f.payload#>>'{lines,0,lineId}'=s.line_id::text AND f.occurred_at IS NOT NULL) AS correct_scope
    FROM scope s JOIN digital_factory_facts f ON f.preparation_id=s.preparation_id
      AND f.payload#>>'{warehouseMotion,reworkId}'=target_id::text
  ), sent AS (
    SELECT m.* FROM motion m,scope s WHERE m.kind='工艺发出' AND m.payload->>'fromReturnId'=s.original_return_id::text
  ), returned AS (
    SELECT m.*, sent.fact_id AS original_send_id FROM motion m JOIN sent
      ON m.payload->>'sendFactId'=sent.fact_id::text AND m.sequence>sent.sequence AND m.occurred_at>=sent.occurred_at
    WHERE m.kind='工艺回仓'
  )
  SELECT EXISTS(SELECT 1 FROM scope s WHERE proof IS NOT NULL
    AND NOT EXISTS(SELECT 1 FROM motion m WHERE m.correct_scope IS NOT TRUE OR m.quantity IS NULL
      OR m.quantity<=0 OR m.quantity<>trunc(m.quantity))
    AND (SELECT count(*) FROM motion)=(SELECT count(*) FROM sent)+(SELECT count(*) FROM returned)
    AND (SELECT sum(quantity) FROM sent)=s.rework_quantity
    AND (SELECT sum(quantity) FROM returned)=s.rework_quantity
    AND NOT EXISTS(SELECT 1 FROM sent WHERE sent.quantity IS DISTINCT FROM
      (SELECT sum(quantity) FROM returned WHERE returned.original_send_id=sent.fact_id))
    AND proof->'requiredQuantity'=to_jsonb(s.rework_quantity) AND proof->'returnedQuantity'=to_jsonb(s.rework_quantity)
    AND (proof->>'physicalCompletedAt')::timestamptz=(SELECT date_trunc('milliseconds',max(occurred_at)) FROM returned)
    AND proof->'returnFactIds'=(SELECT jsonb_agg(fact_id ORDER BY sequence) FROM returned));
$$;

-- source 0310_original_external_craft_final_quantity 2
CREATE FUNCTION guard_original_external_craft_finish_facts() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE proof jsonb;
BEGIN
  SELECT after_state->'externalRepair' INTO proof FROM operation_events
  WHERE event_id=nullif(current_setting('dx_rework.rework_event_id',true),'')::uuid;
  IF NOT original_external_craft_return_snapshot_matches(OLD.rework_order_id,proof) THEN
    RAISE EXCEPTION 'outside craft execution requires complete original return evidence' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;

-- source 0310_original_external_craft_final_quantity 3
CREATE TRIGGER rework_external_craft_original_finish_guard
  BEFORE UPDATE OF status ON rework_orders FOR EACH ROW WHEN (OLD.craft_rework_execution='factory'
    AND OLD.status='in_progress' AND NEW.status='pending_order_review')
  EXECUTE FUNCTION guard_original_external_craft_finish_facts();

-- source 0310_original_external_craft_final_quantity 4
CREATE FUNCTION guard_original_external_craft_confirmation_facts() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE proof jsonb;
BEGIN
  SELECT after_state->'externalRepair' INTO proof FROM operation_events WHERE event_id=NEW.operation_event_id;
  IF EXISTS(SELECT 1 FROM rework_orders WHERE rework_order_id=NEW.rework_order_id AND craft_rework_execution='factory') THEN
    IF NEW.price_snapshot_required OR NOT original_external_craft_return_snapshot_matches(NEW.rework_order_id,proof) THEN
      RAISE EXCEPTION 'outside craft final quantity requires original return evidence and no worker prices' USING ERRCODE='23514';
    END IF;
  ELSIF proof IS NOT NULL THEN
    RAISE EXCEPTION 'outside craft return evidence cannot substitute for original worker reports' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;

-- source 0310_original_external_craft_final_quantity 5
CREATE TRIGGER rework_external_craft_original_confirmation_guard
  BEFORE INSERT ON rework_tail_completion_confirmations FOR EACH ROW
  EXECUTE FUNCTION guard_original_external_craft_confirmation_facts();

-- source 0310_original_external_craft_final_quantity 6
-- The 0129 normal worker audit still applies, including its actor, event,
-- version and old pending checks. Only the already verified pure-factory
-- branch is allowed not to supply a worker-price snapshot.
DO $migration$
DECLARE
  original_guard text;
  original_anchor constant text := 'IF NOT NEW.price_snapshot_required';
  external_path constant text := $path$IF (NOT NEW.price_snapshot_required AND NOT EXISTS (
    SELECT 1 FROM rework_orders target JOIN operation_events event ON event.event_id=NEW.operation_event_id
    WHERE target.rework_order_id=NEW.rework_order_id AND target.craft_rework_execution='factory'
      AND original_external_craft_return_snapshot_matches(target.rework_order_id,event.after_state->'externalRepair')
  ))$path$;
BEGIN
  SELECT p.prosrc INTO original_guard FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname=current_schema() AND p.proname='guard_rework_tail_completion_confirmation';
  IF original_guard IS NULL OR (length(original_guard)-length(replace(original_guard,original_anchor,'')))<>length(original_anchor) THEN
    RAISE EXCEPTION 'unexpected original N05 final quantity audit guard';
  END IF;
  EXECUTE format('CREATE OR REPLACE FUNCTION guard_rework_tail_completion_confirmation() RETURNS trigger LANGUAGE plpgsql AS %L',
    replace(original_guard,original_anchor,external_path));
END $migration$;

-- source 0310_original_external_craft_final_quantity 7
DO $migration$
DECLARE
  original_guard text;
  original_anchor constant text := 'AND item.unit_price IS NULL';
BEGIN
  SELECT p.prosrc INTO original_guard FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname=current_schema() AND p.proname='guard_rework_order_review_insert';
  IF original_guard IS NULL OR (length(original_guard)-length(replace(original_guard,original_anchor,'')))<>length(original_anchor) THEN
    RAISE EXCEPTION 'unexpected original N06 reviewed order audit guard';
  END IF;
  EXECUTE format('CREATE OR REPLACE FUNCTION guard_rework_order_review_insert() RETURNS trigger LANGUAGE plpgsql AS %L',
    replace(original_guard,original_anchor,original_anchor||' AND item.execution_kind<>''external_craft'''));
END $migration$;

-- source 0310_original_external_craft_final_quantity 8
-- Responsibility can reference the actual, non-wage operation even where
-- the charge base is zero. Keep existing allocation, amounts and approval
-- checks unchanged, including an external supplier selected by the handler.
DO $migration$
DECLARE
  original_guard text;
  original_anchor constant text := 'item.execution_kind = ''worker''';
BEGIN
  SELECT p.prosrc INTO original_guard FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname=current_schema() AND p.proname='validate_responsibility_version';
  IF original_guard IS NULL OR (length(original_guard)-length(replace(original_guard,original_anchor,'')))<>length(original_anchor) THEN
    RAISE EXCEPTION 'unexpected original responsibility version guard';
  END IF;
  EXECUTE format('CREATE OR REPLACE FUNCTION validate_responsibility_version(version_id uuid) RETURNS void LANGUAGE plpgsql AS %L',
    replace(original_guard,original_anchor,'('||original_anchor||' OR (item.execution_kind=''external_craft'' AND target_order.craft_rework_execution=''factory''))'));
END $migration$;

-- source 0311_internal_craft_quality_reinspection 1
-- Reinspection appends evidence to the same QC ledger; the original problem
-- row and original rework remain immutable.
ALTER TABLE digital_factory_qc
  ADD COLUMN reinspection_rework_id uuid REFERENCES rework_orders(rework_order_id),
  ADD COLUMN supersedes_check_id uuid REFERENCES digital_factory_qc(check_id),
  ADD CONSTRAINT digital_factory_qc_exact_reinspection_source CHECK ((reinspection_rework_id IS NULL)=(supersedes_check_id IS NULL));

-- source 0311_internal_craft_quality_reinspection 2
CREATE UNIQUE INDEX digital_factory_qc_one_pass_per_internal_rework
  ON digital_factory_qc(reinspection_rework_id) WHERE reinspection_rework_id IS NOT NULL;

-- source 0311_internal_craft_quality_reinspection 3
CREATE UNIQUE INDEX digital_factory_qc_one_reinspection_per_scope
  ON digital_factory_qc(supersedes_check_id) WHERE supersedes_check_id IS NOT NULL;

-- source 0311_internal_craft_quality_reinspection 4
CREATE FUNCTION guard_internal_craft_reinspection() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM rework_orders r JOIN digital_factory_qc original ON original.check_id=r.source_craft_qc_check_id
    WHERE r.rework_order_id=NEW.reinspection_rework_id AND r.craft_rework_execution='internal'
      AND r.status IN ('pending_order_review','pending_final_quantity_ie_review','pending_responsibility_determination',
       'pending_owner_signature','pending_responsibility_action','pending_quantity_adjustment_ie_review','completed')
      AND original.preparation_id=NEW.preparation_id AND original.return_fact_id=NEW.return_fact_id
      AND original.line_id=NEW.line_id AND original.check_id=NEW.supersedes_check_id AND original.quantity_scope IS NOT NULL
      AND original.result='需处理' AND NEW.quantity_scope IS NOT NULL
      AND NEW.quantity_scope->>'unit'='片' AND r.rework_quantity>0
      AND r.rework_quantity<=(original.quantity_scope->>'problemQuantity')::numeric
      AND (NEW.quantity_scope->>'inspectedQuantity')::numeric=(original.quantity_scope->>'inspectedQuantity')::numeric
      AND (NEW.quantity_scope->>'qualifiedQuantity')::numeric=(original.quantity_scope->>'qualifiedQuantity')::numeric+r.rework_quantity
      AND (NEW.quantity_scope->>'problemQuantity')::numeric=(original.quantity_scope->>'problemQuantity')::numeric-r.rework_quantity
      AND EXISTS(SELECT 1 FROM operation_events e WHERE e.entity_type='rework_order' AND e.entity_id=r.rework_order_id::text
        AND e.action IN ('rework.execution.complete','rework.work_report.submit','rework.tail_inspection.submit')
        AND e.after_state->>'status'='pending_order_review'
        AND (e.after_state->>'reworkQuantity')::numeric=r.rework_quantity)
  ) THEN RAISE EXCEPTION 'internal craft reinspection requires original completed work and exact QC quantities' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END;
$$;

-- source 0311_internal_craft_quality_reinspection 5
CREATE TRIGGER digital_factory_qc_native_internal_reinspection BEFORE INSERT ON digital_factory_qc
 FOR EACH ROW WHEN (NEW.reinspection_rework_id IS NOT NULL) EXECUTE FUNCTION guard_internal_craft_reinspection();

-- source 0312_original_garment_quality_rework 1
ALTER TABLE rework_orders
  ADD COLUMN source_garment_qc_event_id uuid REFERENCES digital_production_task_events(event_id),
  ADD CONSTRAINT rework_garment_quality_receipt_scope CHECK (
    source_garment_qc_event_id IS NULL OR
    (rework_kind='qc_rework' AND source_receiving_batch_id IS NOT NULL AND source_craft_qc_check_id IS NULL)
  );

-- source 0312_original_garment_quality_rework 2
CREATE FUNCTION original_garment_qc_problem_quantity(check_id uuid, batch_id uuid, require_current boolean)
RETURNS numeric LANGUAGE sql STABLE AS $$
  SELECT (e.payload->>'quantity')::numeric - (e.payload->>'qualifiedQuantity')::numeric
    FROM digital_production_task_events e
    JOIN digital_production_child_lines scope ON scope.production_order_id=e.resource_id AND scope.module='receiving'
    JOIN receiving_receipts receipt ON receipt.receipt_id=scope.child_id AND receipt.receipt_id::text=e.payload->>'receiptId'
    JOIN receiving_batches batch ON batch.receiving_batch_id=receipt.receiving_batch_id
    LEFT JOIN LATERAL (
      SELECT latest.correction_id,latest.actual_quantity FROM receiving_receipt_corrections latest
      WHERE latest.receipt_id=receipt.receipt_id ORDER BY latest.created_at DESC,latest.correction_id DESC LIMIT 1
    ) correction ON true
   WHERE e.event_id=check_id AND e.event_kind='garment_receipt_qc' AND e.resource_kind='order'
     AND batch.receiving_batch_id=batch_id
     AND jsonb_typeof(e.payload->'quantity')='number' AND jsonb_typeof(e.payload->'qualifiedQuantity')='number'
     AND (e.payload->>'qualifiedQuantity')::numeric>=0
     AND (e.payload->>'quantity')::numeric>(e.payload->>'qualifiedQuantity')::numeric
     AND btrim(e.payload->>'problem')<>''
     AND (NOT require_current OR (
       batch.deleted_at IS NULL
       AND NOT EXISTS(SELECT 1 FROM digital_order_closures closed WHERE closed.production_order_id=e.resource_id)
       AND NOT EXISTS(SELECT 1 FROM digital_production_resource_lifecycle stopped WHERE stopped.state<>'active' AND
         (stopped.resource_kind='order' AND stopped.resource_id=e.resource_id OR stopped.resource_kind='source' AND
          stopped.resource_id=(SELECT o.source_id FROM digital_production_orders o WHERE o.production_order_id=e.resource_id)))
       AND e.payload->>'quantityVersion'=coalesce(correction.correction_id,receipt.receipt_id)::text
       AND e.payload->'quantity'=to_jsonb(coalesce(correction.actual_quantity,receipt.actual_quantity)::bigint)
       AND NOT EXISTS (SELECT 1 FROM digital_production_task_events later
         WHERE later.resource_kind='order' AND later.resource_id=e.resource_id AND later.event_kind=e.event_kind
           AND later.payload->>'receiptId'=e.payload->>'receiptId'
           AND (later.recorded_at,later.event_id)>(e.recorded_at,e.event_id))
     ))
   GROUP BY e.event_id
  HAVING count(*)=1
$$;

-- source 0312_original_garment_quality_rework 3
CREATE FUNCTION guard_original_garment_quality_rework() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE bound numeric;
DECLARE require_current boolean;
BEGIN
  IF TG_OP='UPDATE' AND (NEW.source_garment_qc_event_id IS DISTINCT FROM OLD.source_garment_qc_event_id
    OR NEW.source_receiving_batch_id IS DISTINCT FROM OLD.source_receiving_batch_id) THEN
    RAISE EXCEPTION 'original garment quality source is immutable' USING ERRCODE='23514';
  END IF;
  IF NEW.status IN ('cancelled','deleted') THEN RETURN NEW; END IF;
  require_current := TG_OP='INSERT' OR (OLD.status='draft' AND NEW.status<>'draft');
  IF require_current THEN
    PERFORM 1 FROM receiving_batches WHERE receiving_batch_id=NEW.source_receiving_batch_id FOR SHARE;
  END IF;
  bound := original_garment_qc_problem_quantity(NEW.source_garment_qc_event_id,NEW.source_receiving_batch_id,require_current);
  IF bound IS NULL THEN
    RAISE EXCEPTION 'original garment quality source is missing or outdated' USING ERRCODE='23514';
  END IF;
  IF NEW.rework_quantity IS NULL OR NEW.rework_quantity<1 OR NEW.rework_quantity>bound THEN
    RAISE EXCEPTION 'rework quantity exceeds source garment QC issue quantity ceiling %',bound USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;

-- source 0312_original_garment_quality_rework 4
CREATE TRIGGER rework_original_garment_quality_insert
  BEFORE INSERT ON rework_orders FOR EACH ROW WHEN (NEW.source_garment_qc_event_id IS NOT NULL)
  EXECUTE FUNCTION guard_original_garment_quality_rework();

-- source 0312_original_garment_quality_rework 5
CREATE TRIGGER rework_original_garment_quality_update
  BEFORE UPDATE ON rework_orders FOR EACH ROW WHEN (OLD.source_garment_qc_event_id IS NOT NULL OR NEW.source_garment_qc_event_id IS NOT NULL)
  EXECUTE FUNCTION guard_original_garment_quality_rework();

-- source 0312_original_garment_quality_rework 6
CREATE FUNCTION garment_rework_has_original_report(check_id uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (
    SELECT 1 FROM digital_production_task_events e
    JOIN attachments a ON e.payload->'attachmentIds' ? a.attachment_id::text
      AND a.entity_type='digital_garment_receipt_qc' AND a.entity_id=e.event_id::text
    WHERE e.event_id=check_id AND e.event_kind='garment_receipt_qc' AND e.resource_kind='order'
      AND a.status='ready' AND a.mime_type IN ('image/jpeg','image/png','image/webp')
  )
$$;

-- source 0312_original_garment_quality_rework 7
CREATE OR REPLACE FUNCTION guard_rework_submission_requires_image() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status='draft' AND NEW.status='pending_process_configuration'
     AND NEW.rework_kind='qc_rework'
     AND NOT craft_rework_has_original_report(NEW.source_craft_qc_check_id)
     AND NOT garment_rework_has_original_report(NEW.source_garment_qc_event_id)
     AND NOT EXISTS (
       SELECT 1 FROM attachments a WHERE a.entity_type='rework_order'
         AND a.entity_id=NEW.rework_order_id::text AND a.status='ready'
         AND a.mime_type IN ('image/jpeg','image/png','image/webp')
     )
  THEN
    RAISE EXCEPTION 'N01 submission requires at least one ready rework image' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;

-- source 0312_original_garment_quality_rework 8
CREATE OR REPLACE FUNCTION rework_original_quantity_bound(target_order_id uuid)
RETURNS TABLE(quantity numeric,unit text) LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN orders.source_craft_qc_check_id IS NOT NULL THEN
    least(coalesce((check_row.quantity_scope->>'problemQuantity')::numeric,0),orders.rework_quantity)
    WHEN orders.source_garment_qc_event_id IS NOT NULL THEN
    least(coalesce(original_garment_qc_problem_quantity(orders.source_garment_qc_event_id,orders.source_receiving_batch_id,false),0),
      orders.rework_quantity,rework_source_receiving_actual_quantity(orders.rework_order_id))
    ELSE rework_source_receiving_actual_quantity(orders.rework_order_id) END,
    CASE WHEN orders.source_craft_qc_check_id IS NOT NULL THEN '片' ELSE '件' END
  FROM rework_orders orders
  LEFT JOIN digital_factory_qc check_row ON check_row.check_id=orders.source_craft_qc_check_id
  WHERE orders.rework_order_id=target_order_id AND orders.status<>'deleted'
$$;

-- source 0313_external_craft_repair_continuation 1
-- Explicit continuation of one immutable original issue. Repeating the
-- initial command or the same predecessor can never allocate a second lot.
ALTER TABLE rework_orders
  ADD COLUMN craft_rework_after_id uuid REFERENCES rework_orders(rework_order_id),
  ADD CONSTRAINT rework_craft_continuation_shape CHECK (craft_rework_after_id IS NULL OR
    (source_craft_qc_check_id IS NOT NULL AND craft_rework_execution='factory' AND craft_rework_after_id<>rework_order_id));

-- source 0313_external_craft_repair_continuation 2
DROP INDEX rework_current_craft_qc_source_idx;

-- source 0313_external_craft_repair_continuation 3
CREATE UNIQUE INDEX rework_current_craft_qc_source_lot_idx ON rework_orders
  (source_craft_qc_check_id,(coalesce(craft_rework_after_id,'00000000-0000-0000-0000-000000000000'::uuid)))
  WHERE source_craft_qc_check_id IS NOT NULL AND status NOT IN ('cancelled','deleted');

-- source 0313_external_craft_repair_continuation 4
CREATE FUNCTION craft_repair_can_continue(prior_id uuid,source_id uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS(SELECT 1 FROM rework_orders prior JOIN operation_events completion
      ON completion.entity_type='rework_order' AND completion.entity_id=prior.rework_order_id::text
      AND completion.action='rework.execution.complete'
    WHERE prior.rework_order_id=prior_id AND prior.source_craft_qc_check_id=source_id
      AND prior.craft_rework_execution='factory' AND prior.status NOT IN ('draft','cancelled','deleted','in_progress')
      AND original_external_craft_return_snapshot_matches(prior_id,completion.after_state->'externalRepair'))
$$;

-- source 0313_external_craft_repair_continuation 5
-- Drafts reserve a command identity but never create a physical movement.
-- A cancelled case with a real old shipment cannot free those pieces.
CREATE FUNCTION craft_repair_unallocated(source_id uuid,excluded_id uuid) RETURNS numeric LANGUAGE sql STABLE AS $$
  SELECT greatest(0,(q.quantity_scope->>'problemQuantity')::numeric-coalesce((
    SELECT sum(r.rework_quantity) FROM rework_orders r WHERE r.source_craft_qc_check_id=q.check_id
      AND r.rework_order_id IS DISTINCT FROM excluded_id AND (r.status NOT IN ('cancelled','deleted') OR EXISTS(
        SELECT 1 FROM digital_factory_facts f WHERE f.preparation_id=q.preparation_id AND f.kind='工艺发出'
          AND f.payload#>>'{warehouseMotion,reworkId}'=r.rework_order_id::text
          AND f.payload#>>'{warehouseMotion,checkId}'=q.check_id::text))
  ),0)) FROM digital_factory_qc q WHERE q.check_id=source_id
$$;

-- source 0313_external_craft_repair_continuation 6
CREATE OR REPLACE FUNCTION guard_rework_original_craft_quality_source() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  source_check digital_factory_qc%ROWTYPE;
  source_factory text;
BEGIN
  IF TG_OP='UPDATE' AND (NEW.source_craft_qc_check_id IS DISTINCT FROM OLD.source_craft_qc_check_id
    OR NEW.craft_rework_execution IS DISTINCT FROM OLD.craft_rework_execution
    OR NEW.craft_rework_after_id IS DISTINCT FROM OLD.craft_rework_after_id) THEN
    RAISE EXCEPTION 'original craft rework source and execution kind cannot be replaced' USING ERRCODE='55000';
  END IF;
  IF NEW.source_craft_qc_check_id IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT * INTO source_check FROM digital_factory_qc WHERE check_id=NEW.source_craft_qc_check_id FOR UPDATE;
  IF NOT FOUND OR source_check.result<>'需处理' OR source_check.quantity_scope IS NULL
    OR NEW.rework_quantity<>trunc(NEW.rework_quantity)
    OR NEW.rework_quantity>(source_check.quantity_scope->>'problemQuantity')::numeric THEN
    RAISE EXCEPTION 'rework quantity exceeds current craft problem scope' USING ERRCODE='23514';
  END IF;
  IF TG_OP='UPDATE' AND NEW.style_no IS DISTINCT FROM OLD.style_no THEN
    RAISE EXCEPTION 'the original craft issue style cannot be replaced' USING ERRCODE='55000';
  END IF;
  IF NEW.craft_rework_execution='factory' THEN
    SELECT f.payload#>>'{warehouseMotion,factoryId}' INTO source_factory FROM digital_factory_facts f
      WHERE f.preparation_id=source_check.preparation_id AND f.fact_id=source_check.return_fact_id AND f.kind='工艺回仓';
    IF source_factory IS NULL OR NEW.processing_factory_type IS DISTINCT FROM 'supplier'
      OR NEW.processing_factory_supplier_id::text IS DISTINCT FROM source_factory THEN
      RAISE EXCEPTION 'external craft repair must use the actual original factory' USING ERRCODE='23514';
    END IF;
  ELSIF NEW.processing_factory_type IS DISTINCT FROM 'own_factory' THEN
    RAISE EXCEPTION 'internal craft repair must use the original own-factory execution' USING ERRCODE='23514';
  END IF;
  IF (TG_OP='INSERT' OR (OLD.status='draft' AND NEW.status NOT IN ('draft','cancelled','deleted'))) THEN
    IF TG_OP='UPDATE' AND current_setting('dx_rework.craft_rework_check_id',true) IS DISTINCT FROM source_check.check_id::text THEN
      RAISE EXCEPTION 'craft rework submission requires current original QC verification' USING ERRCODE='55000';
    END IF;
    IF EXISTS (SELECT 1 FROM digital_factory_qc q
      WHERE q.preparation_id=source_check.preparation_id AND q.return_fact_id=source_check.return_fact_id
        AND q.line_id=source_check.line_id AND to_jsonb(q)->>'supersedes_check_id'=source_check.check_id::text) THEN
      RAISE EXCEPTION 'original craft check is no longer current' USING ERRCODE='55000';
    END IF;
    IF NEW.craft_rework_after_id IS NOT NULL AND NOT craft_repair_can_continue(NEW.craft_rework_after_id,source_check.check_id) THEN
      RAISE EXCEPTION 'continuation requires the exact prior external repair to finish' USING ERRCODE='23514';
    END IF;
  END IF;
  IF NEW.status NOT IN ('cancelled','deleted')
    AND NEW.rework_quantity>craft_repair_unallocated(source_check.check_id,NEW.rework_order_id) THEN
    RAISE EXCEPTION 'rework quantity exceeds unallocated original craft pieces' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;

-- source 0314_sourcing_adopt_confirmed_ie_basis 1
-- The sourcing worksheet keeps using its original immutable IE projection.
-- An adopted row points to a published budget, whose existing reference points
-- to the original confirmed quotation and its precise processing-price row.
ALTER TABLE sourcing_ie_quotes
  ADD COLUMN adopted_budget_order_id uuid,
  ADD COLUMN adopted_budget_version integer,
  ADD COLUMN adopted_quotation_row_id uuid,
  ADD CONSTRAINT sourcing_ie_quote_adopted_budget_fk FOREIGN KEY (adopted_budget_order_id,adopted_budget_version)
    REFERENCES digital_budget_versions(production_order_id,version) MATCH FULL,
  ADD CONSTRAINT sourcing_ie_quote_adoption_complete CHECK (
    (adopted_budget_order_id IS NULL) = (adopted_quotation_row_id IS NULL)
  );

-- source 0314_sourcing_adopt_confirmed_ie_basis 2
DO $$
DECLARE item record;
BEGIN
  FOR item IN SELECT conname,pg_get_expr(conbin,conrelid) AS expression FROM pg_constraint
    WHERE conrelid='sourcing_case_transitions'::regclass AND contype='c'
      AND pg_get_expr(conbin,conrelid) LIKE '%business_action%'
  LOOP
    EXECUTE format('ALTER TABLE sourcing_case_transitions DROP CONSTRAINT %I',item.conname);
    EXECUTE format('ALTER TABLE sourcing_case_transitions ADD CONSTRAINT %I CHECK ((%s) OR business_action IN (''created_with_ie_basis'',''correction_retained_ie_basis''))',
      item.conname,item.expression);
  END LOOP;
END;
$$;

-- source 0314_sourcing_adopt_confirmed_ie_basis 3
CREATE OR REPLACE FUNCTION guard_sourcing_ie_quote_insert()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  source_case sourcing_cases%ROWTYPE;
  previous_version integer;
  adoption_actor uuid;
BEGIN
  PERFORM 1 FROM sourcing_cases WHERE sourcing_case_id=NEW.sourcing_case_id FOR UPDATE;
  SELECT * INTO source_case FROM sourcing_case_facts_at(NEW.sourcing_case_id);
  SELECT COALESCE(max(quote_version),0) INTO previous_version
  FROM sourcing_ie_quotes WHERE sourcing_case_id=NEW.sourcing_case_id;
  IF source_case.sourcing_case_id IS NULL
    OR NEW.quote_version<>previous_version+1
    OR NEW.quantity<>source_case.order_quantity THEN
    RAISE EXCEPTION 'IE quote must price the immutable order quantity in pending IE quote state'
      USING ERRCODE='23514';
  END IF;
  IF NEW.adopted_budget_order_id IS NOT NULL THEN
    IF NOT (
      previous_version=0 AND sourcing_current_status(NEW.sourcing_case_id) IS NULL OR
      previous_version>0 AND sourcing_current_status(NEW.sourcing_case_id)='pending_merchandiser_correction'
       AND EXISTS(SELECT 1 FROM sourcing_ie_quotes earlier
         WHERE earlier.sourcing_case_id=NEW.sourcing_case_id AND earlier.quote_version=previous_version
           AND earlier.adopted_budget_order_id=NEW.adopted_budget_order_id
           AND earlier.adopted_budget_version<NEW.adopted_budget_version)
       AND NOT EXISTS(SELECT 1 FROM sourcing_approval_snapshots approval WHERE approval.sourcing_case_id=NEW.sourcing_case_id)
    ) OR NOT EXISTS(
      SELECT 1
      FROM digital_production_child_links link
      JOIN digital_production_orders mother ON mother.production_order_id=link.production_order_id
      JOIN digital_budget_documents budget ON budget.production_order_id=link.production_order_id AND budget.status='published'
      JOIN digital_budget_versions snapshot ON snapshot.production_order_id=budget.production_order_id AND snapshot.version=budget.version
      JOIN digital_quotation_versions version ON version.quote_id=snapshot.quote_id AND version.version=snapshot.quote_version
      JOIN digital_quotation_documents quotation ON quotation.quote_id=version.quote_id
      CROSS JOIN LATERAL jsonb_array_elements(version.document->'rows') AS part(row)
      CROSS JOIN LATERAL (SELECT version.price_sources->(NEW.adopted_quotation_row_id::text) AS field) AS price
      WHERE link.module='sourcing' AND link.child_id=NEW.sourcing_case_id
        AND link.production_order_id=NEW.adopted_budget_order_id
        AND snapshot.version=NEW.adopted_budget_version
        AND quotation.production_order_id=link.production_order_id
        AND quotation.source_id IS NOT DISTINCT FROM mother.source_id AND version.customer_code=mother.customer_code
        AND quotation.confirmed_version=version.version AND quotation.version=version.version
        AND version.assembly->'rows'->(NEW.adopted_quotation_row_id::text)->>'kind'='ie'
        AND version.assembly->'rows'->(NEW.adopted_quotation_row_id::text)->>'sourceRef'='ie:processing'
        AND part.row->>'rowId'=NEW.adopted_quotation_row_id::text AND part.row->>'unit'='件'
        AND part.row->>'consumption'='1' AND (part.row->>'unitPrice')::numeric=NEW.unit_price
        AND (snapshot.document->>'outsourcingUnitPrice')::numeric=NEW.unit_price
        AND price.field->>'actorId'=NEW.quoted_by::text AND (price.field->>'recordedAt')::timestamptz=NEW.quoted_at
        AND price.field->>'role' IN ('ie_reviewer','root_superuser')
    ) THEN
      RAISE EXCEPTION 'sourcing IE adoption requires its original published budget and confirmed processing price' USING ERRCODE='23514';
    END IF;
    IF previous_version=0 THEN adoption_actor := source_case.created_by;
    ELSE
      SELECT event.actor_id INTO adoption_actor FROM operation_events event
      JOIN digital_production_orders mother ON mother.production_order_id=NEW.adopted_budget_order_id
      WHERE event.event_id=NEW.operation_event_id
        AND (event.actor_id=mother.primary_merchandiser_id OR event.actor_roles @> ARRAY['root_superuser']::text[]);
      IF adoption_actor IS NULL THEN RAISE EXCEPTION 'IE re-adoption needs the current order authority' USING ERRCODE='42501'; END IF;
    END IF;
    PERFORM sourcing_require_operation_event(NEW.operation_event_id,NEW.request_id,adoption_actor,
      'sourcing.ie_basis.adopt','sourcing:inquiry:create',NEW.sourcing_case_id,NEW.quote_reason);
    RETURN NEW;
  END IF;
  IF sourcing_current_status(NEW.sourcing_case_id) IS DISTINCT FROM 'pending_ie_quote' OR EXISTS(
    SELECT 1 FROM sourcing_ie_quotes WHERE sourcing_case_id=NEW.sourcing_case_id AND adopted_budget_order_id IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'this sourcing case cannot receive a new manual IE quotation' USING ERRCODE='23514';
  END IF;
  PERFORM sourcing_require_operation_event(
    NEW.operation_event_id,NEW.request_id,NEW.quoted_by,
    'sourcing.ie_price.quote','sourcing:price:quote',
    NEW.sourcing_case_id,NEW.quote_reason
  );
  RETURN NEW;
END;
$$;

-- source 0314_sourcing_adopt_confirmed_ie_basis 4
CREATE OR REPLACE FUNCTION guard_sourcing_transition_insert()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  previous_transition sourcing_case_transitions%ROWTYPE;
  expected_from text;
  expected_to text;
  expected_event_action text;
  expected_capability text;
  supporting_fact_exists boolean := true;
BEGIN
  IF NEW.business_action='price_reapplication_effective' THEN
    PERFORM 1 FROM sourcing_cases WHERE sourcing_case_id=NEW.sourcing_case_id FOR UPDATE;
    SELECT * INTO previous_transition FROM sourcing_case_transitions WHERE sourcing_case_id=NEW.sourcing_case_id ORDER BY sequence DESC LIMIT 1;
    IF NEW.sequence<>previous_transition.sequence+1 OR NEW.from_status IS DISTINCT FROM previous_transition.to_status
      OR NEW.to_status<>'pending_finance_reconciliation' OR NOT EXISTS(
        SELECT 1 FROM sourcing_decisions decision JOIN operation_events event ON event.event_id=decision.operation_event_id
        WHERE decision.sourcing_case_id=NEW.sourcing_case_id AND decision.source_type='price_reapplication'
          AND decision.operation_event_id=NEW.operation_event_id AND event.actor_id=NEW.actor_id AND event.request_id=NEW.request_id
      ) THEN RAISE EXCEPTION 'price effect transition requires its approved version and current order state' USING ERRCODE='55000'; END IF;
    RETURN NEW;
  END IF;
  PERFORM 1 FROM sourcing_cases
  WHERE sourcing_case_id=NEW.sourcing_case_id FOR UPDATE;
  SELECT * INTO previous_transition
  FROM sourcing_case_transitions
  WHERE sourcing_case_id=NEW.sourcing_case_id
  ORDER BY sequence DESC
  LIMIT 1;

  IF NEW.business_action='created_with_ie_basis' THEN
    IF previous_transition.sourcing_transition_id IS NOT NULL OR NEW.sequence<>1 OR NEW.from_status IS NOT NULL
      OR NEW.to_status<>'pending_management_decision' OR NOT EXISTS(
       SELECT 1 FROM sourcing_cases source JOIN sourcing_ie_quotes quote USING(sourcing_case_id)
       WHERE source.sourcing_case_id=NEW.sourcing_case_id AND source.operation_event_id=NEW.operation_event_id
         AND quote.quote_version=1 AND quote.adopted_budget_order_id IS NOT NULL
         AND quote.quantity=(SELECT COALESCE(sum(line.quantity),0) FROM sourcing_ie_quote_lines line
           WHERE line.sourcing_ie_quote_id=quote.sourcing_ie_quote_id AND line.unit_price=quote.unit_price)
      ) THEN RAISE EXCEPTION 'sourcing creation requires its exact adopted IE quotation and lines' USING ERRCODE='23514'; END IF;
    PERFORM sourcing_require_operation_event(NEW.operation_event_id,NEW.request_id,NEW.actor_id,
      'sourcing.case.create','sourcing:inquiry:create',NEW.sourcing_case_id,NEW.transition_reason);
    RETURN NEW;
  END IF;

  IF previous_transition.sourcing_transition_id IS NULL THEN
    IF NEW.sequence<>1 OR NEW.from_status IS NOT NULL
      OR NEW.to_status<>'pending_ie_quote' OR NEW.business_action<>'created' THEN
      RAISE EXCEPTION 'first sourcing transition must create a pending IE quote case'
        USING ERRCODE='23514';
    END IF;
  ELSIF NEW.sequence<>previous_transition.sequence+1
    OR NEW.from_status IS DISTINCT FROM previous_transition.to_status THEN
    RAISE EXCEPTION 'sourcing transitions must be sequential from current state'
      USING ERRCODE='23514';
  END IF;

  IF NEW.business_action='contract_content_revised' THEN
    IF NEW.from_status NOT IN ('closed','pending_exception_verification') OR NEW.to_status<>'pending_finance_reconciliation' THEN
      RAISE EXCEPTION 'contract revision must reopen the financial review stage' USING ERRCODE='23514';
    END IF;
    IF EXISTS(SELECT 1 FROM sourcing_contract_schedule_changes change
      JOIN sourcing_contract_documents document ON document.sourcing_contract_document_id=change.reserved_document_id
      WHERE change.sourcing_case_id=NEW.sourcing_case_id AND change.status='published'
        AND change.publish_event_id=NEW.operation_event_id AND document.status='ready'
        AND document.sourcing_contract_document_id=(SELECT sourcing_contract_document_id FROM sourcing_contract_documents
          WHERE sourcing_case_id=NEW.sourcing_case_id ORDER BY contract_version DESC LIMIT 1)) THEN
      PERFORM sourcing_require_operation_event(NEW.operation_event_id,NEW.request_id,NEW.actor_id,
        'sourcing.contract.schedule.publish','sourcing:decision:record',NEW.sourcing_case_id,NEW.transition_reason);
      RETURN NEW;
    END IF;
    PERFORM sourcing_require_operation_event(NEW.operation_event_id,NEW.request_id,NEW.actor_id,
      'sourcing.contract.content.revise','sourcing:contract:record',NEW.sourcing_case_id,NEW.transition_reason);
    IF NOT EXISTS(SELECT 1 FROM operation_events e
      JOIN sourcing_contract_documents d ON d.sourcing_contract_document_id=(e.after_state->>'documentId')::uuid
      JOIN sourcing_contract_content_overrides c USING(sourcing_contract_document_id)
      JOIN operation_events edit ON edit.event_id=c.operation_event_id
      WHERE e.event_id=NEW.operation_event_id AND e.actor_roles @> ARRAY['root_superuser']::text[]
        AND d.sourcing_case_id=NEW.sourcing_case_id AND d.prepared_by=NEW.actor_id
        AND d.revision_of::text=e.before_state->>'documentId' AND edit.after_state->>'mode'='manual_content'
        AND d.status='generation_pending' AND d.sourcing_contract_document_id=(SELECT sourcing_contract_document_id
          FROM sourcing_contract_documents WHERE sourcing_case_id=NEW.sourcing_case_id ORDER BY contract_version DESC LIMIT 1)
    ) THEN RAISE EXCEPTION 'financial review reopen requires the new root contract revision' USING ERRCODE='42501'; END IF;
    RETURN NEW;
  END IF;

  IF NEW.business_action IN ('returned_to_merchandiser','correction_submitted','correction_retained_ie_basis') THEN
    IF EXISTS(SELECT 1 FROM sourcing_approval_snapshots WHERE sourcing_case_id=NEW.sourcing_case_id) THEN
      RAISE EXCEPTION 'approved facts cannot be returned' USING ERRCODE='55000';
    END IF;
    IF NEW.business_action='returned_to_merchandiser' THEN
      IF NEW.from_status NOT IN ('pending_ie_quote','pending_management_decision','pending_owner_approval')
        OR NEW.to_status<>'pending_merchandiser_correction' THEN
        RAISE EXCEPTION 'invalid correction return' USING ERRCODE='23514'; END IF;
      PERFORM sourcing_require_operation_event(NEW.operation_event_id,NEW.request_id,NEW.actor_id,
        'sourcing.case.return','sourcing:owner:approve',NEW.sourcing_case_id,NEW.transition_reason);
      IF NOT EXISTS(SELECT 1 FROM operation_events WHERE event_id=NEW.operation_event_id
        AND (actor_roles && ARRAY['root_superuser','owner_group']::text[])) THEN
        RAISE EXCEPTION 'return requires owner authority' USING ERRCODE='55000'; END IF;
    ELSE
      IF NEW.from_status<>'pending_merchandiser_correction'
        OR NEW.to_status IS DISTINCT FROM (CASE WHEN NEW.business_action='correction_retained_ie_basis'
          THEN 'pending_management_decision' ELSE 'pending_ie_quote' END)
        OR (NEW.business_action='correction_retained_ie_basis') IS DISTINCT FROM EXISTS(
          SELECT 1 FROM sourcing_ie_quotes quote WHERE quote.sourcing_case_id=NEW.sourcing_case_id
            AND quote.adopted_budget_order_id IS NOT NULL
        )
        OR NEW.business_action='correction_retained_ie_basis' AND NOT EXISTS(
          SELECT 1 FROM sourcing_ie_quotes quote
          JOIN digital_budget_documents budget ON budget.production_order_id=quote.adopted_budget_order_id
            AND budget.version=quote.adopted_budget_version AND budget.status='published'
          JOIN digital_quotation_documents quotation ON quotation.quote_id=budget.quote_id
            AND quotation.confirmed_version=budget.quote_version AND quotation.version=budget.quote_version
          WHERE quote.sourcing_case_id=NEW.sourcing_case_id
            AND NOT EXISTS(
              SELECT 1
              FROM (SELECT position,quantity FROM sourcing_ie_quote_lines
                WHERE sourcing_ie_quote_id=quote.sourcing_ie_quote_id) original
              FULL JOIN (SELECT position,quantity FROM current_sourcing_case_lines
                WHERE sourcing_case_id=NEW.sourcing_case_id) current USING(position)
              WHERE original.quantity IS DISTINCT FROM current.quantity
            )
        )
        OR NOT EXISTS(SELECT 1 FROM sourcing_case_corrections WHERE operation_event_id=NEW.operation_event_id
          AND sourcing_case_id=NEW.sourcing_case_id) THEN
        RAISE EXCEPTION 'resubmission requires correction fact' USING ERRCODE='23514'; END IF;
      PERFORM sourcing_require_operation_event(NEW.operation_event_id,NEW.request_id,NEW.actor_id,
        'sourcing.case.correct','sourcing:inquiry:create',NEW.sourcing_case_id,NEW.transition_reason);
    END IF;
    IF NEW.transition_reason IS NULL OR length(btrim(NEW.transition_reason)) NOT BETWEEN 1 AND 500 THEN
      RAISE EXCEPTION 'correction reason required' USING ERRCODE='23514'; END IF;
    RETURN NEW;
  END IF;

  IF NEW.business_action='factory_change_effective' THEN
    IF NOT (
      (NEW.from_status='pending_management_decision'
        AND NEW.to_status IN ('pending_owner_approval','pending_finance_reconciliation'))
      OR (NEW.from_status IN (
        'pending_owner_approval','pending_factory_change_verification',
        'pending_exception_verification','closed'
      ) AND NEW.to_status='pending_finance_reconciliation')
    )
      OR NOT EXISTS (
        SELECT 1
        FROM sourcing_decisions decision_row
        JOIN sourcing_factory_change_requests request_row
          ON request_row.factory_change_request_id=decision_row.source_change_request_id
        WHERE decision_row.sourcing_case_id=NEW.sourcing_case_id
          AND decision_row.operation_event_id=NEW.operation_event_id
          AND decision_row.source_type='factory_change'
      )
      OR NOT EXISTS (
        SELECT 1 FROM operation_events event_row
        WHERE event_row.event_id=NEW.operation_event_id
          AND event_row.request_id=NEW.request_id
          AND event_row.actor_id=NEW.actor_id
          AND event_row.action='sourcing.factory_change.effective'
          AND event_row.authorization_capability IN (
            'sourcing:decision:record','sourcing:factory_change:verify','sourcing:owner:approve'
          )
          AND event_row.entity_type='sourcing_case'
          AND event_row.entity_id=NEW.sourcing_case_id::text
          AND event_row.reason IS NOT DISTINCT FROM NEW.transition_reason
          AND (
            NEW.from_status<>'pending_management_decision'
            OR (
              event_row.authorization_capability='sourcing:owner:approve'
              AND NEW.to_status='pending_finance_reconciliation'
            )
            OR (
              event_row.authorization_capability<>'sourcing:owner:approve'
              AND NEW.to_status='pending_owner_approval'
            )
          )
      ) THEN
      RAISE EXCEPTION 'effective factory change must refresh the approved decision'
        USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END IF;

  SELECT rule.from_status,rule.to_status,rule.event_action,rule.capability
  INTO expected_from,expected_to,expected_event_action,expected_capability
  FROM (VALUES
    ('created',NULL::text,'pending_ie_quote','sourcing.case.create','sourcing:inquiry:create'),
    ('ie_price_quoted','pending_ie_quote','pending_management_decision','sourcing.ie_price.quote','sourcing:price:quote'),
    ('management_decision_recorded','pending_management_decision','pending_owner_approval','sourcing.management_decision.record','sourcing:decision:record'),
    ('owner_approved','pending_owner_approval','pending_finance_reconciliation','sourcing.owner.approve','sourcing:owner:approve'),
    ('owner_rejected','pending_owner_approval','pending_management_decision','sourcing.owner.reject','sourcing:owner:approve'),
    ('contract_recorded','pending_contract','pending_finance_reconciliation','sourcing.contract.record','sourcing:contract:record'),
    ('contract_stage_retired','pending_contract','pending_finance_reconciliation','sourcing.contract_stage.retire','system:migration'),
    ('factory_change_requested','pending_finance_reconciliation','pending_factory_change_verification','sourcing.factory_change.request','sourcing:factory_change:request'),
    ('factory_change_approved','pending_factory_change_verification','pending_finance_reconciliation','sourcing.factory_change.approved','sourcing:factory_change:verify'),
    ('factory_change_rejected','pending_factory_change_verification','pending_finance_reconciliation','sourcing.factory_change.rejected','sourcing:factory_change:verify'),
    ('finance_matched','pending_finance_reconciliation','closed','sourcing.finance.matched','sourcing:finance:reconcile'),
    ('finance_difference','pending_finance_reconciliation','pending_exception_verification','sourcing.finance.difference','sourcing:finance:reconcile'),
    ('exception_reopened_for_contract','pending_exception_verification','pending_contract','sourcing.exception.reopen_contract','sourcing:exception:verify'),
    ('exception_reopened_for_reconciliation','pending_exception_verification','pending_finance_reconciliation','sourcing.exception.reopen_reconciliation','sourcing:exception:verify'),
    ('exception_closed','pending_exception_verification','closed','sourcing.exception.close','sourcing:exception:verify')
  ) AS rule(action,from_status,to_status,event_action,capability)
  WHERE rule.action=NEW.business_action;

  IF expected_event_action IS NULL
    OR NEW.from_status IS DISTINCT FROM expected_from
    OR NEW.to_status<>expected_to THEN
    RAISE EXCEPTION 'sourcing state transition is not allowed'
      USING ERRCODE='23514';
  END IF;

  supporting_fact_exists := CASE NEW.business_action
    WHEN 'created' THEN EXISTS(
      SELECT 1 FROM sourcing_cases source_case
      WHERE source_case.sourcing_case_id=NEW.sourcing_case_id
        AND source_case.operation_event_id=NEW.operation_event_id
    )
    WHEN 'ie_price_quoted' THEN EXISTS(
      SELECT 1 FROM sourcing_ie_quotes quote_row
      WHERE quote_row.sourcing_case_id=NEW.sourcing_case_id
        AND quote_row.operation_event_id=NEW.operation_event_id
    )
    WHEN 'management_decision_recorded' THEN EXISTS(
      SELECT 1 FROM sourcing_decisions decision_row
      WHERE decision_row.sourcing_case_id=NEW.sourcing_case_id
        AND decision_row.operation_event_id=NEW.operation_event_id
        AND decision_row.source_type IN ('initial','management_revision')
    )
    WHEN 'owner_approved' THEN EXISTS(
      SELECT 1 FROM sourcing_owner_decisions owner_decision
      WHERE owner_decision.sourcing_case_id=NEW.sourcing_case_id
        AND owner_decision.operation_event_id=NEW.operation_event_id
        AND owner_decision.decision='approved'
    )
    WHEN 'owner_rejected' THEN EXISTS(
      SELECT 1 FROM sourcing_owner_decisions owner_decision
      WHERE owner_decision.sourcing_case_id=NEW.sourcing_case_id
        AND owner_decision.operation_event_id=NEW.operation_event_id
        AND owner_decision.decision='rejected'
    )
    WHEN 'contract_stage_retired' THEN true
    WHEN 'contract_recorded' THEN EXISTS(
      SELECT 1 FROM sourcing_contract_executions contract_row
      WHERE contract_row.sourcing_case_id=NEW.sourcing_case_id
        AND contract_row.operation_event_id=NEW.operation_event_id
    )
    WHEN 'factory_change_requested' THEN EXISTS(
      SELECT 1 FROM sourcing_factory_change_requests request_row
      WHERE request_row.sourcing_case_id=NEW.sourcing_case_id
        AND request_row.operation_event_id=NEW.operation_event_id
    )
    WHEN 'factory_change_approved' THEN EXISTS(
      SELECT 1
      FROM sourcing_factory_change_decisions verification
      JOIN sourcing_factory_change_requests request_row
        ON request_row.factory_change_request_id=verification.factory_change_request_id
      JOIN sourcing_decisions decision_row
        ON decision_row.source_change_request_id=request_row.factory_change_request_id
       AND decision_row.operation_event_id=verification.operation_event_id
      WHERE request_row.sourcing_case_id=NEW.sourcing_case_id
        AND verification.operation_event_id=NEW.operation_event_id
        AND verification.decision='approved'
    )
    WHEN 'factory_change_rejected' THEN EXISTS(
      SELECT 1
      FROM sourcing_factory_change_decisions verification
      JOIN sourcing_factory_change_requests request_row
        ON request_row.factory_change_request_id=verification.factory_change_request_id
      WHERE request_row.sourcing_case_id=NEW.sourcing_case_id
        AND verification.operation_event_id=NEW.operation_event_id
        AND verification.decision='rejected'
    )
    WHEN 'finance_matched' THEN EXISTS(
      SELECT 1 FROM sourcing_finance_reconciliations reconciliation
      WHERE reconciliation.sourcing_case_id=NEW.sourcing_case_id
        AND reconciliation.operation_event_id=NEW.operation_event_id
        AND reconciliation.result='match'
    )
    WHEN 'finance_difference' THEN EXISTS(
      SELECT 1 FROM sourcing_finance_reconciliations reconciliation
      WHERE reconciliation.sourcing_case_id=NEW.sourcing_case_id
        AND reconciliation.operation_event_id=NEW.operation_event_id
        AND reconciliation.result='difference'
    )
    ELSE true
  END;

  IF supporting_fact_exists IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'sourcing transition requires its matching immutable business fact'
      USING ERRCODE='55000';
  END IF;

  PERFORM sourcing_require_operation_event(
    NEW.operation_event_id,NEW.request_id,NEW.actor_id,
    expected_event_action,expected_capability,
    NEW.sourcing_case_id,NEW.transition_reason
  );
  RETURN NEW;
END;
$$;

-- source 0314_sourcing_adopt_confirmed_ie_basis 5
CREATE OR REPLACE FUNCTION guard_sourcing_decision_insert()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  source_case sourcing_cases%ROWTYPE;
  current_quote sourcing_ie_quotes%ROWTYPE;
  previous_decision sourcing_decisions%ROWTYPE;
  previous_owner_decision sourcing_owner_decisions%ROWTYPE;
  source_change sourcing_factory_change_requests%ROWTYPE;
  source_verification sourcing_factory_change_decisions%ROWTYPE;
BEGIN
  IF NEW.source_type='price_reapplication' THEN
    PERFORM sourcing_validate_price_effect(NEW);
    RETURN NEW;
  END IF;
  PERFORM 1 FROM sourcing_cases WHERE sourcing_case_id=NEW.sourcing_case_id FOR UPDATE;
  SELECT * INTO source_case FROM sourcing_case_facts_at(NEW.sourcing_case_id);
  IF source_case.sourcing_case_id IS NULL OR NEW.quantity IS DISTINCT FROM (CASE WHEN NEW.source_type='factory_change' THEN (SELECT sum(quantity) FROM sourcing_factory_remaining_lines(NEW.sourcing_case_id,NEW.supersedes_decision_id)) ELSE source_case.order_quantity END) THEN
    RAISE EXCEPTION 'sourcing decision quantity must match the immutable order quantity'
      USING ERRCODE='23514';
  END IF;
  PERFORM sourcing_require_active_factory(
    NEW.supplier_id,NEW.supplier_code_snapshot,NEW.supplier_name_snapshot
  );
  SELECT * INTO previous_decision
  FROM sourcing_decisions
  WHERE sourcing_case_id=NEW.sourcing_case_id
  ORDER BY decision_version DESC
  LIMIT 1;

  IF NEW.source_type IN ('initial','management_revision') THEN
    SELECT * INTO current_quote
    FROM sourcing_ie_quotes
    WHERE sourcing_case_id=NEW.sourcing_case_id
    ORDER BY quote_version DESC
    LIMIT 1;
    IF sourcing_current_status(NEW.sourcing_case_id)<>'pending_management_decision'
      OR current_quote.sourcing_ie_quote_id IS NULL
      OR NEW.source_ie_quote_id<>current_quote.sourcing_ie_quote_id THEN
      RAISE EXCEPTION 'management decision must reference the current IE quote'
        USING ERRCODE='23514';
    END IF;
    IF NEW.source_type='initial' THEN
      IF previous_decision.sourcing_decision_id IS NOT NULL
        OR NEW.decision_version<>1
        OR NEW.supersedes_decision_id IS NOT NULL THEN
        RAISE EXCEPTION 'first management decision must be version 1'
          USING ERRCODE='23514';
      END IF;
    ELSE
      SELECT * INTO previous_owner_decision
      FROM sourcing_owner_decisions
      WHERE sourcing_decision_id=previous_decision.sourcing_decision_id
        AND decision='rejected';
      IF previous_decision.sourcing_decision_id IS NULL
        OR (previous_owner_decision.sourcing_owner_decision_id IS NULL AND NOT EXISTS(
          SELECT 1 FROM sourcing_case_corrections correction JOIN sourcing_case_transitions transition
            ON transition.operation_event_id=correction.operation_event_id
          WHERE correction.sourcing_case_id=NEW.sourcing_case_id
            AND correction.corrected_at>=previous_decision.decided_at
            AND (correction.corrected_at<=current_quote.quoted_at
              OR current_quote.adopted_budget_order_id IS NOT NULL AND transition.business_action='correction_retained_ie_basis')))
        OR NEW.decision_version<>previous_decision.decision_version+1
        OR NEW.supersedes_decision_id<>previous_decision.sourcing_decision_id THEN
        RAISE EXCEPTION 'management revision must supersede the owner-rejected decision'
          USING ERRCODE='23514';
      END IF;
    END IF;
    PERFORM sourcing_require_operation_event(
      NEW.operation_event_id,NEW.request_id,NEW.decided_by,
      'sourcing.management_decision.record','sourcing:decision:record',
      NEW.sourcing_case_id,NEW.decision_reason
    );
  ELSE
    IF previous_decision.sourcing_decision_id IS NULL
      OR NEW.decision_version<>previous_decision.decision_version+1
      OR NEW.supersedes_decision_id<>previous_decision.sourcing_decision_id THEN
      RAISE EXCEPTION 'factory change decision must supersede the current decision'
        USING ERRCODE='23514';
    END IF;
    SELECT * INTO source_change
    FROM sourcing_factory_change_requests
    WHERE factory_change_request_id=NEW.source_change_request_id
      AND sourcing_case_id=NEW.sourcing_case_id
      AND from_decision_id=previous_decision.sourcing_decision_id;
    SELECT * INTO source_verification
    FROM sourcing_factory_change_decisions
    WHERE factory_change_request_id=NEW.source_change_request_id
      AND decision='approved'
      AND operation_event_id=NEW.operation_event_id;
    IF source_change.factory_change_request_id IS NULL
      OR source_verification.factory_change_decision_id IS NULL
      OR (
        (source_change.requires_owner_approval OR source_change.initiator_role='owner_group')
        AND source_verification.decision_role<>'owner_group'
      )
      OR (
        NOT source_change.requires_owner_approval
        AND source_change.initiator_role<>'owner_group'
        AND source_verification.decision_role<>'production_management'
      )
      OR (NEW.supplier_id,NEW.supplier_code_snapshot,NEW.supplier_name_snapshot,
          NEW.unit_price,NEW.quantity,NEW.total_amount)
        IS DISTINCT FROM
         (source_change.proposed_supplier_id,source_change.proposed_supplier_code_snapshot,
          source_change.proposed_supplier_name_snapshot,source_change.proposed_unit_price,
          (SELECT sum(quantity) FROM sourcing_factory_remaining_lines(NEW.sourcing_case_id,NEW.supersedes_decision_id)),
          (SELECT sum(round(NEW.unit_price*quantity,2)) FROM sourcing_factory_remaining_lines(NEW.sourcing_case_id,NEW.supersedes_decision_id))) THEN
      RAISE EXCEPTION 'effective factory change must match its approved immutable request'
        USING ERRCODE='55000';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM operation_events event_row
      WHERE event_row.event_id=NEW.operation_event_id
        AND event_row.request_id=NEW.request_id
        AND event_row.actor_id=NEW.decided_by
        AND event_row.action='sourcing.factory_change.effective'
        AND event_row.authorization_capability IN (
          'sourcing:decision:record','sourcing:factory_change:verify','sourcing:owner:approve'
        )
        AND event_row.entity_type='sourcing_case'
        AND event_row.entity_id=NEW.sourcing_case_id::text
        AND event_row.reason IS NOT DISTINCT FROM NEW.decision_reason
    ) THEN
      RAISE EXCEPTION 'factory change effect requires its authorized operation event'
        USING ERRCODE='55000';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

-- source 0314_sourcing_adopt_confirmed_ie_basis 6
CREATE OR REPLACE FUNCTION require_sourcing_case_initial_transition()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM sourcing_case_transitions transition_row
    WHERE transition_row.sourcing_case_id=NEW.sourcing_case_id
      AND transition_row.sequence=1
      AND ((transition_row.business_action='created' AND transition_row.to_status='pending_ie_quote')
        OR (transition_row.business_action='created_with_ie_basis' AND transition_row.to_status='pending_management_decision'))
      AND transition_row.operation_event_id=NEW.operation_event_id
  ) THEN
    RAISE EXCEPTION 'sourcing case requires its audited initial transition'
      USING ERRCODE='55000';
  END IF;
  RETURN NEW;
END;
$$;

-- source 0314_sourcing_adopt_confirmed_ie_basis 7
CREATE OR REPLACE FUNCTION guard_sourcing_budget_price_correction()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  source_case sourcing_cases%ROWTYPE;
  audit_event operation_events%ROWTYPE;
  current_price numeric(14,4);
  expected_version integer;
  current_status text;
BEGIN
  SELECT * INTO source_case FROM sourcing_cases
  WHERE sourcing_case_id=NEW.sourcing_case_id FOR UPDATE;

  IF source_case.sourcing_case_id IS NULL OR source_case.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'budget correction requires an active sourcing case' USING ERRCODE='55000';
  END IF;
  IF EXISTS (SELECT 1 FROM sourcing_approval_snapshots approval WHERE approval.sourcing_case_id=NEW.sourcing_case_id) THEN
    RAISE EXCEPTION 'approved sourcing numbers are locked' USING ERRCODE='55000';
  END IF;

  current_status := sourcing_current_status(NEW.sourcing_case_id);
  SELECT * INTO audit_event FROM operation_events WHERE event_id=NEW.operation_event_id;
  IF current_status NOT IN ('pending_ie_quote','pending_management_decision','pending_owner_approval') AND NOT (
    current_status='pending_merchandiser_correction' AND audit_event.action='sourcing.ie_basis.budget_price.adopt'
  ) THEN
    RAISE EXCEPTION 'budget correction is only allowed before owner approval' USING ERRCODE='55000';
  END IF;

  SELECT correction.new_unit_price, correction.correction_version + 1
    INTO current_price, expected_version
  FROM sourcing_budget_price_corrections correction
  WHERE correction.sourcing_case_id=NEW.sourcing_case_id
  ORDER BY correction.correction_version DESC LIMIT 1;

  IF current_price IS NULL THEN current_price := source_case.daxing_unit_price; expected_version := 1; END IF;

  IF current_price IS NULL
    OR NEW.old_unit_price IS DISTINCT FROM current_price
    OR NEW.correction_version IS DISTINCT FROM expected_version THEN
    RAISE EXCEPTION 'budget correction does not continue the current price history' USING ERRCODE='55000';
  END IF;

  IF audit_event.action='sourcing.ie_basis.budget_price.adopt' THEN
    IF current_status<>'pending_merchandiser_correction' OR NOT EXISTS(
      SELECT 1 FROM sourcing_ie_quotes quote JOIN operation_events adoption ON adoption.event_id=quote.operation_event_id
      WHERE quote.sourcing_case_id=NEW.sourcing_case_id AND quote.adopted_budget_order_id IS NOT NULL AND quote.quote_version>1
        AND quote.quote_version=(SELECT max(latest.quote_version) FROM sourcing_ie_quotes latest WHERE latest.sourcing_case_id=NEW.sourcing_case_id)
        AND quote.unit_price=NEW.new_unit_price AND quote.adopted_budget_version::text=audit_event.after_state->>'budgetVersion'
        AND adoption.request_id=NEW.request_id AND adoption.actor_id=NEW.corrected_by AND adoption.action='sourcing.ie_basis.adopt'
    ) THEN RAISE EXCEPTION 'new budget price requires the exact current IE adoption' USING ERRCODE='55000'; END IF;
    PERFORM sourcing_require_operation_event(NEW.operation_event_id,NEW.request_id,NEW.corrected_by,
      'sourcing.ie_basis.budget_price.adopt','sourcing:inquiry:create',NEW.sourcing_case_id,NEW.reason);
    IF audit_event.after_state->>'correctionVersion' IS DISTINCT FROM NEW.correction_version::text THEN
      RAISE EXCEPTION 'new budget price requires the exact correction version' USING ERRCODE='55000'; END IF;
    RETURN NEW;
  END IF;

  IF audit_event.event_id IS NULL
    OR audit_event.action<>'sourcing.budget_price.correct'
    OR audit_event.entity_type<>'sourcing_case'
    OR audit_event.entity_id<>NEW.sourcing_case_id::text
    OR audit_event.authorization_capability<>'sourcing:inquiry:create'
    OR NOT (audit_event.actor_roles @> ARRAY['root_superuser']::text[])
    OR audit_event.actor_id<>NEW.corrected_by
    OR audit_event.request_id<>NEW.request_id
    OR audit_event.reason IS DISTINCT FROM NEW.reason
    OR audit_event.after_state->>'budgetPriceCorrected' IS DISTINCT FROM 'true'
    OR (audit_event.after_state->>'correctionVersion')::integer IS DISTINCT FROM NEW.correction_version THEN
    RAISE EXCEPTION 'budget correction requires its immutable operation event' USING ERRCODE='55000';
  END IF;

  RETURN NEW;
END;
$$;

-- source 0315_development_comment_revision_lineage 1
-- The immutable comment is not consumed forever. An explicit new intent may
-- start only from its latest, actually published revision target.
ALTER TABLE digital_development_revision_comment_adoptions
 DROP CONSTRAINT digital_development_revision_comment_adoptions_comment_id_key,
 ADD COLUMN adoption_number integer NOT NULL DEFAULT 1 CHECK (adoption_number>0),
 ADD COLUMN previous_source_id uuid,
 ADD COLUMN previous_round_number integer,
 ADD CONSTRAINT development_comment_adoption_number UNIQUE(comment_id,adoption_number),
 ADD CONSTRAINT development_comment_adoption_previous FOREIGN KEY(previous_source_id,previous_round_number)
  REFERENCES digital_development_revision_comment_adoptions(source_id,round_number) MATCH FULL,
 ADD CONSTRAINT development_comment_adoption_lineage_shape CHECK ((adoption_number=1)=(previous_source_id IS NULL));

-- source 0315_development_comment_revision_lineage 2
CREATE FUNCTION guard_development_revision_comment_lineage() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE previous digital_development_revision_comment_adoptions%ROWTYPE;
BEGIN
 IF NEW.adoption_number=1 THEN RETURN NEW; END IF;
 SELECT * INTO previous FROM digital_development_revision_comment_adoptions
 WHERE comment_id=NEW.comment_id ORDER BY adoption_number DESC LIMIT 1;
 IF previous.source_id IS NULL OR previous.adoption_number+1<>NEW.adoption_number
   OR previous.source_id IS DISTINCT FROM NEW.previous_source_id
   OR previous.round_number IS DISTINCT FROM NEW.previous_round_number
   OR NOT EXISTS(SELECT 1 FROM digital_development_documents d WHERE d.source_id=previous.source_id AND d.status='published')
   OR NOT ( (NEW.source_id=previous.source_id AND NEW.round_number>previous.round_number)
     OR EXISTS(SELECT 1 FROM digital_development_revision_sources related
       WHERE related.source_id=NEW.source_id AND related.parent_source_id=previous.source_id
         AND related.parent_round>=previous.round_number)) THEN
   RAISE EXCEPTION 'A repeated comment adoption requires its latest published revision target' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END;
$$;

-- source 0315_development_comment_revision_lineage 3
CREATE TRIGGER digital_development_revision_comment_lineage_guard BEFORE INSERT ON digital_development_revision_comment_adoptions
 FOR EACH ROW EXECUTE FUNCTION guard_development_revision_comment_lineage();

-- source 0316_sourcing_contract_generation_attempts 1
ALTER TABLE sourcing_contract_documents
  ADD COLUMN generation_attempt_id uuid,
  ADD COLUMN generation_lease_until timestamptz,
  ADD CONSTRAINT sourcing_contract_generation_lease_pair
    CHECK ((generation_attempt_id IS NULL) = (generation_lease_until IS NULL));

-- source 0316_sourcing_contract_generation_attempts 2
CREATE INDEX sourcing_contract_generation_queue
  ON sourcing_contract_documents(prepared_at, sourcing_contract_document_id)
  WHERE status IN ('generation_pending','generating') AND cardinality(missing_fields)=0;

-- source 0316_sourcing_contract_generation_attempts 3
-- Durable inventory for private objects. Only an attachment bound to a ready
-- document is published. Failed or interrupted writes leave recoverable metadata.
CREATE TABLE sourcing_contract_generation_staging (
  generation_attempt_id uuid PRIMARY KEY,
  sourcing_contract_document_id uuid NOT NULL REFERENCES sourcing_contract_documents,
  object_key text NOT NULL UNIQUE,
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  staged_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  published_attachment_id uuid REFERENCES attachments,
  discarded_at timestamptz
);

-- source 0317_development_draft_discard_ownership 1
-- UI-01. Keep the audit and immutable original data. An old initialization
-- can only be ignored when it is the exact source-creation placeholder.
CREATE FUNCTION digital_development_draft_creation_shell(target uuid, original_event uuid, original_actor uuid) RETURNS boolean
LANGUAGE sql STABLE AS $$
 SELECT EXISTS (
  SELECT 1 FROM digital_production_sources s JOIN audit_events e
    ON e.id=original_event AND e.entity_id=s.source_id::text AND e.actor_id=s.created_by
  WHERE s.source_id=target AND s.draft_reserved IS NULL AND s.created_by=original_actor
    AND e.action='digital_source_created' AND e.entity_type='digital_production'
 )
$$;

-- source 0317_development_draft_discard_ownership 2
CREATE OR REPLACE FUNCTION digital_development_draft_discardable(target uuid, owner_id uuid, expected_version integer) RETURNS boolean
LANGUAGE sql STABLE AS $$
 SELECT EXISTS(
  SELECT 1 FROM digital_production_sources s JOIN digital_development_source_lifecycle l USING(source_id)
  LEFT JOIN digital_development_documents d USING(source_id)
  WHERE s.source_id=target AND s.created_by=owner_id AND l.is_draft AND digital_whole_order_active('source',target)
   AND (d.source_id IS NULL OR d.status='draft' AND d.published_at IS NULL AND d.task_id IS NULL)
   AND COALESCE(d.version,0)=expected_version
 ) AND NOT EXISTS(SELECT 1 FROM digital_development_revision_sources WHERE source_id=target OR parent_source_id=target OR root_source_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_development_rounds WHERE source_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_development_pattern_links WHERE source_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_development_route_facts WHERE source_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_development_execution_facts WHERE source_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_development_material_events WHERE source_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_development_technical_enrollments e WHERE e.source_id=target
  AND NOT EXISTS(SELECT 1 FROM audit_events a WHERE a.entity_id=target::text AND a.id::text=e.event_key
   AND digital_development_draft_creation_shell(target,a.id,e.created_by)))
 AND NOT EXISTS(SELECT 1 FROM digital_development_cycle_rounds WHERE source_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_development_artifact_heads WHERE source_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_development_final_comments WHERE source_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_development_amendments WHERE source_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_development_amendment_drafts WHERE source_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_development_dispatch WHERE source_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_preparation_responsibilities WHERE resource_kind='source' AND resource_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_production_task_access WHERE source_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_preparation_material_versions WHERE resource_kind='source' AND resource_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_preparation_rule_adoptions a WHERE a.resource_kind='source' AND a.resource_id=target
  AND (a.revision<>1 OR a.basis_revision IS DISTINCT FROM 'creation:'||a.creation_event_id
   OR NOT digital_development_draft_creation_shell(target,a.creation_event_id,a.adopted_by)))
 AND NOT EXISTS(SELECT 1 FROM digital_quotation_documents WHERE source_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_order_time_subjects WHERE source_id=target AND effective)
 AND NOT EXISTS(SELECT 1 FROM digital_order_time_requests WHERE source_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_short_lead_requests WHERE source_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_order_time_plan_versions WHERE source_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_timeline_adoptions WHERE source_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_development_sla_plans p WHERE p.source_id=target
  AND (p.revision<>1 OR cardinality(p.route_nodes)<>0 OR p.plan_json->'anchors' IS DISTINCT FROM '{}'::jsonb
   OR NOT EXISTS(SELECT 1 FROM audit_events a WHERE a.entity_id=target::text AND a.id::text=p.event_key
    AND digital_development_draft_creation_shell(target,a.id,p.created_by))))
 AND NOT EXISTS(SELECT 1 FROM digital_production_resource_lifecycle WHERE resource_kind='source' AND resource_id=target)
 AND NOT EXISTS(SELECT 1 FROM audit_events WHERE entity_type='digital_development_handover' AND entity_id=target::text
  AND action IN ('design_sample_handed_over','design_electronic_documents_shared'))
$$;

-- source 0317_development_draft_discard_ownership 3
CREATE OR REPLACE FUNCTION guard_development_draft_discard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE original_owner uuid;
BEGIN
 SELECT created_by INTO original_owner FROM digital_production_sources WHERE source_id=NEW.source_id FOR UPDATE;
 IF (NEW.actor_id IS DISTINCT FROM original_owner AND NOT access_is_root_actor(NEW.actor_id))
  OR NOT digital_development_draft_discardable(NEW.source_id,original_owner,NEW.draft_version)
  OR NOT EXISTS(SELECT 1 FROM audit_events e WHERE e.id=NEW.audit_event_id
   AND e.actor_id=NEW.actor_id AND e.entity_id=NEW.source_id::text AND e.entity_type='digital_production'
   AND e.action='digital_development_draft_discarded' AND e.before_state->>'version'=NEW.draft_version::text
   AND e.after_state->>'ownerId'=original_owner::text
   AND e.xmin::text=(txid_current()%4294967296)::text)
 THEN RAISE EXCEPTION 'draft discard requires a current authorized draft and its exact audit' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END;
$$;

-- source 0318_development_designer_corrections 1
-- Separate designer corrections from returned clerk tasks without altering old versions.
ALTER TABLE digital_development_amendments
 ADD COLUMN amendment_kind text NOT NULL DEFAULT 'returned_task',
 ADD COLUMN correction_event_id uuid UNIQUE REFERENCES audit_events(id),
 ALTER COLUMN task_id DROP NOT NULL,
 ALTER COLUMN draft_version DROP NOT NULL;

-- source 0318_development_designer_corrections 2
ALTER TABLE digital_development_amendments ADD CONSTRAINT development_amendment_exact_kind CHECK (
 (amendment_kind='returned_task' AND task_id IS NOT NULL AND draft_version IS NOT NULL AND correction_event_id IS NULL)
 OR (amendment_kind='designer_correction' AND task_id IS NULL AND draft_version IS NULL AND correction_event_id IS NOT NULL)
);

-- source 0318_development_designer_corrections 3
-- A published preorder can later save current technical inputs as a newer draft.
-- Its immutable procurement publication and intervening designer versions remain readable.
CREATE OR REPLACE VIEW digital_development_effective_documents AS
SELECT d.source_id,COALESCE(a.document_version,d.version) AS version,d.status,COALESCE(a.document,d.document) AS document,
 d.published_at,d.task_id,COALESCE(a.published_by,d.updated_by) AS updated_by,COALESCE(a.published_at,d.updated_at) AS updated_at
FROM digital_development_documents d LEFT JOIN LATERAL(
 SELECT * FROM digital_development_amendments WHERE source_id=d.source_id AND round_number=1 AND document_version>d.version
 ORDER BY document_version DESC LIMIT 1
)a ON true;

-- source 0318_development_designer_corrections 4
CREATE FUNCTION guard_development_designer_correction() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.amendment_kind='designer_correction' AND NOT EXISTS(
   SELECT 1 FROM audit_events e JOIN digital_production_sources s ON e.entity_id=s.source_id::text
   WHERE e.id=NEW.correction_event_id AND s.source_id=NEW.source_id AND e.actor_id=NEW.published_by
    AND (e.actor_id=s.created_by OR access_is_root_actor(e.actor_id))
    AND e.entity_type='digital_development' AND e.action='development_designer_correction'
    AND e.before_state->>'version'=NEW.base_document_version::text
    AND e.after_state->>'version'=NEW.document_version::text AND e.after_state->>'round'=NEW.round_number::text
    AND e.after_state->'changes'=NEW.changes AND e.after_state->>'reason'=NEW.reason
    AND e.xmin::text=(txid_current()%4294967296)::text
 ) THEN RAISE EXCEPTION 'designer correction requires its exact source and audit' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END;
$$;

-- source 0318_development_designer_corrections 5
CREATE TRIGGER development_designer_correction_evidence BEFORE INSERT ON digital_development_amendments
 FOR EACH ROW EXECUTE FUNCTION guard_development_designer_correction();

-- source 0319_warehouse_receipt_reconciliation 1
-- An audit trail of links to immutable evidence. It contains no receipt amounts.
CREATE TABLE digital_warehouse_receipt_reconciliations (
  resource_kind text NOT NULL CHECK (resource_kind IN ('order','source')),
  resource_id uuid NOT NULL,
  original_record_id uuid NOT NULL,
  original_version integer NOT NULL,
  quantity_row_key text NOT NULL,
  generation integer NOT NULL CHECK (generation>0),
  state text NOT NULL CHECK (state IN ('confirmed','revoked')),
  binding jsonb NOT NULL CHECK (jsonb_typeof(binding)='object'),
  proof_attachment_ids uuid[] NOT NULL DEFAULT '{}',
  actor_id uuid NOT NULL REFERENCES app_users(id),
  recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (original_record_id,original_version,quantity_row_key,generation),
  FOREIGN KEY (original_record_id,original_version) REFERENCES digital_preparation_material_versions (record_id,version)
);

-- source 0319_warehouse_receipt_reconciliation 2
CREATE INDEX warehouse_receipt_reconciliation_resource
  ON digital_warehouse_receipt_reconciliations (resource_kind,resource_id,original_record_id,original_version,generation DESC);

-- source 0319_warehouse_receipt_reconciliation 3
CREATE TRIGGER journey_fact_dirty BEFORE INSERT ON digital_warehouse_receipt_reconciliations
  FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT $1->>''resource_kind'' AS kind,($1->>''resource_id'')::uuid AS id');

-- source 0319_warehouse_receipt_reconciliation 4
CREATE TRIGGER warehouse_receipt_reconciliation_no_edit BEFORE UPDATE OR DELETE ON digital_warehouse_receipt_reconciliations
 FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0319_warehouse_receipt_reconciliation 5
CREATE TRIGGER warehouse_receipt_reconciliation_no_truncate BEFORE TRUNCATE ON digital_warehouse_receipt_reconciliations
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0320_warehouse_receipt_cutover 1
-- One append-only epoch per legacy whole-entry group. Unlisted groups retain
-- their existing write/read path; safe_read never restores the legacy write.
CREATE TABLE digital_warehouse_receipt_cutovers (
 resource_kind text NOT NULL CHECK (resource_kind IN ('source','order')),
 resource_id uuid NOT NULL,
 generation integer NOT NULL CHECK (generation>0),
 mode text NOT NULL CHECK (mode IN ('active','safe_read')),
 scope_keys jsonb NOT NULL CHECK (jsonb_typeof(scope_keys)='array' AND jsonb_array_length(scope_keys)>0),
 request_id uuid NOT NULL UNIQUE,
 release_sha text NOT NULL CHECK (release_sha ~ '^[0-9a-f]{40}$'),
 operator_label text NOT NULL CHECK (length(btrim(operator_label)) BETWEEN 1 AND 120),
 reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 1000),
 basis jsonb NOT NULL CHECK (jsonb_typeof(basis)='object'),
 recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY (resource_kind,resource_id,generation)
);

-- source 0320_warehouse_receipt_cutover 2
CREATE TRIGGER warehouse_receipt_cutover_no_edit BEFORE UPDATE OR DELETE ON digital_warehouse_receipt_cutovers
 FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0320_warehouse_receipt_cutover 3
CREATE TRIGGER warehouse_receipt_cutover_no_truncate BEFORE TRUNCATE ON digital_warehouse_receipt_cutovers
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();

-- source 0320_warehouse_receipt_cutover 4
CREATE TRIGGER journey_fact_dirty BEFORE INSERT ON digital_warehouse_receipt_cutovers
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change('SELECT $1->>''resource_kind'' AS kind,($1->>''resource_id'')::uuid AS id');

-- source 0321_development_draft_review_inbox 1
-- Preserve all original draft-discard protections. Only one exact returned
-- development publication application may take the additional audited path.
CREATE FUNCTION digital_development_draft_discardable(target uuid, owner_id uuid, expected_version integer, approval_id uuid, approval_version integer) RETURNS boolean
LANGUAGE sql STABLE AS $$
 SELECT EXISTS(
  SELECT 1 FROM digital_production_sources s JOIN digital_development_source_lifecycle l USING(source_id)
  LEFT JOIN digital_development_documents d USING(source_id)
  WHERE s.source_id=target AND s.created_by=owner_id AND l.is_draft AND digital_whole_order_active('source',target)
   AND (d.source_id IS NULL OR d.status='draft' AND d.published_at IS NULL AND d.task_id IS NULL)
   AND COALESCE(d.version,0)=expected_version
 ) AND NOT EXISTS(SELECT 1 FROM digital_development_revision_sources WHERE source_id=target OR parent_source_id=target OR root_source_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_development_rounds WHERE source_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_development_pattern_links WHERE source_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_development_route_facts WHERE source_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_development_execution_facts WHERE source_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_development_material_events WHERE source_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_development_technical_enrollments e WHERE e.source_id=target
  AND NOT EXISTS(SELECT 1 FROM audit_events a WHERE a.entity_id=target::text AND a.id::text=e.event_key
   AND digital_development_draft_creation_shell(target,a.id,e.created_by)))
 AND NOT EXISTS(SELECT 1 FROM digital_development_cycle_rounds WHERE source_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_development_artifact_heads WHERE source_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_development_final_comments WHERE source_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_development_amendments WHERE source_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_development_amendment_drafts WHERE source_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_development_dispatch WHERE source_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_preparation_responsibilities WHERE resource_kind='source' AND resource_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_production_task_access WHERE source_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_preparation_material_versions WHERE resource_kind='source' AND resource_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_preparation_rule_adoptions a WHERE a.resource_kind='source' AND a.resource_id=target
  AND (a.revision<>1 OR a.basis_revision IS DISTINCT FROM 'creation:'||a.creation_event_id
   OR NOT digital_development_draft_creation_shell(target,a.creation_event_id,a.adopted_by)))
 AND NOT EXISTS(SELECT 1 FROM digital_quotation_documents WHERE source_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_order_time_subjects WHERE source_id=target AND effective)
 AND (
  approval_id IS NULL AND approval_version IS NULL
   AND NOT EXISTS(SELECT 1 FROM digital_order_time_requests WHERE source_id=target)
  OR approval_id IS NOT NULL AND approval_version IS NOT NULL
   AND EXISTS(SELECT 1 FROM digital_order_time_requests r WHERE r.source_id=target AND r.request_id=approval_id
    AND r.version=approval_version AND r.designer_id=owner_id AND r.state='returned'
    AND r.operation_json->>'kind'='development_publish' AND r.operation_json->>'sourceId'=target::text)
   AND NOT EXISTS(SELECT 1 FROM digital_order_time_requests r WHERE r.source_id=target AND r.request_id<>approval_id)
   AND NOT EXISTS(SELECT 1 FROM digital_development_documents d WHERE d.source_id=target
    AND d.document#>>'{customerOrderDraft,stage}'='preorder')
 )
 AND NOT EXISTS(SELECT 1 FROM digital_short_lead_requests WHERE source_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_order_time_plan_versions WHERE source_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_timeline_adoptions WHERE source_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_development_sla_plans p WHERE p.source_id=target
  AND (p.revision<>1 OR cardinality(p.route_nodes)<>0 OR p.plan_json->'anchors' IS DISTINCT FROM '{}'::jsonb
   OR NOT EXISTS(SELECT 1 FROM audit_events a WHERE a.entity_id=target::text AND a.id::text=p.event_key
    AND digital_development_draft_creation_shell(target,a.id,p.created_by))))
 AND NOT EXISTS(SELECT 1 FROM digital_production_resource_lifecycle WHERE resource_kind='source' AND resource_id=target)
 AND NOT EXISTS(SELECT 1 FROM audit_events WHERE entity_type='digital_development_handover' AND entity_id=target::text
  AND action IN ('design_sample_handed_over','design_electronic_documents_shared'))
$$;

-- source 0321_development_draft_review_inbox 2
CREATE OR REPLACE FUNCTION digital_development_draft_discardable(target uuid, owner_id uuid, expected_version integer) RETURNS boolean
LANGUAGE sql STABLE AS $$
 SELECT digital_development_draft_discardable(target,owner_id,expected_version,NULL::uuid,NULL::integer)
$$;

-- source 0321_development_draft_review_inbox 3
CREATE OR REPLACE FUNCTION guard_development_draft_discard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE original_owner uuid; evidence jsonb; request_id uuid; request_version integer; has_approval boolean;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('digital-production-task-lifecycle-v1',0));
 SELECT created_by INTO original_owner FROM digital_production_sources WHERE source_id=NEW.source_id FOR UPDATE;
 SELECT e.before_state INTO evidence FROM audit_events e WHERE e.id=NEW.audit_event_id
  AND e.actor_id=NEW.actor_id AND e.entity_id=NEW.source_id::text AND e.entity_type='digital_production'
  AND e.action='digital_development_draft_discarded' AND e.before_state->>'version'=NEW.draft_version::text
  AND e.after_state->>'ownerId'=original_owner::text
  AND e.xmin::text=(txid_current()%4294967296)::text;
 has_approval:=evidence ? 'approvalRequestId' OR evidence ? 'approvalVersion';
 IF has_approval THEN
  SELECT r.request_id,r.version INTO request_id,request_version FROM digital_order_time_requests r
   WHERE r.source_id=NEW.source_id AND r.request_id::text=evidence->>'approvalRequestId'
    AND r.version::text=evidence->>'approvalVersion' FOR SHARE;
  PERFORM 1 FROM digital_development_documents WHERE source_id=NEW.source_id FOR SHARE;
 END IF;
 IF evidence IS NULL
  OR (NEW.actor_id IS DISTINCT FROM original_owner AND NOT access_is_root_actor(NEW.actor_id))
  OR (has_approval AND request_id IS NULL)
  OR NOT digital_development_draft_discardable(NEW.source_id,original_owner,NEW.draft_version,request_id,request_version)
 THEN RAISE EXCEPTION 'draft discard requires a current authorized draft and its exact audit' USING ERRCODE='23514'; END IF;
 IF has_approval AND NOT access_is_root_actor(NEW.actor_id) AND NOT (
  'sample_designer'=ANY(access_authorized_actor_roles(NEW.actor_id,'pattern_room:orders:create'))
 ) THEN RAISE EXCEPTION 'returned draft discard requires an active design owner' USING ERRCODE='42501'; END IF;
 RETURN NEW;
END;
$$;

-- source 0322_development_draft_withdraw_discard 1
-- Only extend the original exact approval match to withdrawn requests.
CREATE OR REPLACE FUNCTION digital_development_draft_discardable(target uuid, owner_id uuid, expected_version integer, approval_id uuid, approval_version integer) RETURNS boolean
LANGUAGE sql STABLE AS $$
 SELECT EXISTS(
  SELECT 1 FROM digital_production_sources s JOIN digital_development_source_lifecycle l USING(source_id)
  LEFT JOIN digital_development_documents d USING(source_id)
  WHERE s.source_id=target AND s.created_by=owner_id AND l.is_draft AND digital_whole_order_active('source',target)
   AND (d.source_id IS NULL OR d.status='draft' AND d.published_at IS NULL AND d.task_id IS NULL)
   AND COALESCE(d.version,0)=expected_version
 ) AND NOT EXISTS(SELECT 1 FROM digital_development_revision_sources WHERE source_id=target OR parent_source_id=target OR root_source_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_development_rounds WHERE source_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_development_pattern_links WHERE source_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_development_route_facts WHERE source_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_development_execution_facts WHERE source_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_development_material_events WHERE source_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_development_technical_enrollments e WHERE e.source_id=target
  AND NOT EXISTS(SELECT 1 FROM audit_events a WHERE a.entity_id=target::text AND a.id::text=e.event_key
   AND digital_development_draft_creation_shell(target,a.id,e.created_by)))
 AND NOT EXISTS(SELECT 1 FROM digital_development_cycle_rounds WHERE source_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_development_artifact_heads WHERE source_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_development_final_comments WHERE source_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_development_amendments WHERE source_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_development_amendment_drafts WHERE source_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_development_dispatch WHERE source_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_preparation_responsibilities WHERE resource_kind='source' AND resource_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_production_task_access WHERE source_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_preparation_material_versions WHERE resource_kind='source' AND resource_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_preparation_rule_adoptions a WHERE a.resource_kind='source' AND a.resource_id=target
  AND (a.revision<>1 OR a.basis_revision IS DISTINCT FROM 'creation:'||a.creation_event_id
   OR NOT digital_development_draft_creation_shell(target,a.creation_event_id,a.adopted_by)))
 AND NOT EXISTS(SELECT 1 FROM digital_quotation_documents WHERE source_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_order_time_subjects WHERE source_id=target AND effective)
 AND (
  approval_id IS NULL AND approval_version IS NULL
   AND NOT EXISTS(SELECT 1 FROM digital_order_time_requests WHERE source_id=target)
  OR approval_id IS NOT NULL AND approval_version IS NOT NULL
   AND EXISTS(SELECT 1 FROM digital_order_time_requests r WHERE r.source_id=target AND r.request_id=approval_id
    AND r.version=approval_version AND r.designer_id=owner_id AND r.state IN ('returned','withdrawn')
    AND r.operation_json->>'kind'='development_publish' AND r.operation_json->>'sourceId'=target::text)
   AND NOT EXISTS(SELECT 1 FROM digital_order_time_requests r WHERE r.source_id=target AND r.request_id<>approval_id)
   AND NOT EXISTS(SELECT 1 FROM digital_development_documents d WHERE d.source_id=target
    AND d.document#>>'{customerOrderDraft,stage}'='preorder')
 )
 AND NOT EXISTS(SELECT 1 FROM digital_short_lead_requests WHERE source_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_order_time_plan_versions WHERE source_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_timeline_adoptions WHERE source_id=target)
 AND NOT EXISTS(SELECT 1 FROM digital_development_sla_plans p WHERE p.source_id=target
  AND (p.revision<>1 OR cardinality(p.route_nodes)<>0 OR p.plan_json->'anchors' IS DISTINCT FROM '{}'::jsonb
   OR NOT EXISTS(SELECT 1 FROM audit_events a WHERE a.entity_id=target::text AND a.id::text=p.event_key
    AND digital_development_draft_creation_shell(target,a.id,p.created_by))))
 AND NOT EXISTS(SELECT 1 FROM digital_production_resource_lifecycle WHERE resource_kind='source' AND resource_id=target)
 AND NOT EXISTS(SELECT 1 FROM audit_events WHERE entity_type='digital_development_handover' AND entity_id=target::text
  AND action IN ('design_sample_handed_over','design_electronic_documents_shared'))
$$;

-- source 0323_development_draft_discard_policy 1
-- Draft-box membership, blocking approval and the displayed approval token are
-- separate facts. Use caller privileges and keep all original business rows.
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
 WHERE s.source_id=target AND l.is_draft AND digital_whole_order_active('source',target)
  AND (d.source_id IS NULL OR d.status='draft' AND d.published_at IS NULL AND d.task_id IS NULL)
  AND (coalesce(s.workbench_generated_number,false) OR d.document#>>'{customerOrderDraft,stage}' IS DISTINCT FROM 'preorder')
$$;

-- source 0323_development_draft_discard_policy 2
CREATE OR REPLACE FUNCTION digital_development_draft_discardable(target uuid, owner_id uuid, expected_version integer, approval_id uuid, approval_version integer) RETURNS boolean
LANGUAGE sql STABLE AS $$
 SELECT EXISTS (
  SELECT 1 FROM digital_development_draft_box_snapshot(target) box
  WHERE box.owner_id=$2 AND box.draft_version=expected_version AND box.can_discard
   AND box.approval_id IS NOT DISTINCT FROM $4 AND box.approval_version IS NOT DISTINCT FROM $5
 )
$$;

-- source 0324_secondary_craft_rework_pricing 1
-- A rework references the existing step, physical facts and quotation. It is
-- not another quote, approval or execution ledger, and performs no backfill.
CREATE TABLE digital_development_craft_reworks (
 rework_id uuid PRIMARY KEY,
 source_id uuid NOT NULL REFERENCES digital_production_sources(source_id),
 document_round integer NOT NULL CHECK (document_round>0),
 document_version integer NOT NULL CHECK (document_version>0),
 step_id uuid NOT NULL REFERENCES digital_timeline_craft_steps(step_id),
 attempt integer NOT NULL CHECK (attempt>0),
 original_sample_fact_id uuid NOT NULL REFERENCES digital_development_route_facts(fact_id),
 problem text NOT NULL CHECK (length(btrim(problem)) BETWEEN 1 AND 1000),
 quote_id uuid NOT NULL REFERENCES digital_quotation_documents(quote_id),
 quote_row_id uuid NOT NULL,
 original_decision_id uuid NOT NULL REFERENCES digital_secondary_craft_quote_decisions(decision_id),
 price_choice text NOT NULL CHECK (price_choice IN ('keep','requote')),
 price_restored_at timestamptz,
 price_restored_by uuid REFERENCES app_users(id),
 task_id uuid REFERENCES digital_production_tasks(task_id),
 version integer NOT NULL DEFAULT 1 CHECK (version>0),
 created_by uuid NOT NULL REFERENCES app_users(id),
 created_at timestamptz NOT NULL,
 closed_at timestamptz,
 CHECK ((price_restored_at IS NULL)=(price_restored_by IS NULL)),
 CHECK (price_choice='requote' OR price_restored_at IS NULL),
 UNIQUE (source_id,step_id,attempt),
 UNIQUE (source_id,original_sample_fact_id),
 UNIQUE (task_id),
 UNIQUE (rework_id,quote_id,quote_row_id)
);

-- source 0324_secondary_craft_rework_pricing 2
CREATE UNIQUE INDEX digital_development_craft_reworks_active_step
 ON digital_development_craft_reworks(source_id,step_id) WHERE closed_at IS NULL;

-- source 0324_secondary_craft_rework_pricing 3
CREATE UNIQUE INDEX digital_development_craft_reworks_active_quote_row
 ON digital_development_craft_reworks(quote_id,quote_row_id) WHERE closed_at IS NULL;

-- source 0324_secondary_craft_rework_pricing 4
ALTER TABLE digital_secondary_craft_quote_revisions ADD COLUMN craft_rework_id uuid;

-- source 0324_secondary_craft_rework_pricing 5
ALTER TABLE digital_secondary_craft_quote_revisions ADD CONSTRAINT secondary_craft_revision_rework_row
 FOREIGN KEY (craft_rework_id,quote_id,row_id)
 REFERENCES digital_development_craft_reworks(rework_id,quote_id,quote_row_id);

-- source 0324_secondary_craft_rework_pricing 6
CREATE INDEX secondary_craft_revision_rework_link ON digital_secondary_craft_quote_revisions(craft_rework_id,revision DESC)
 WHERE craft_rework_id IS NOT NULL;

-- source 0324_secondary_craft_rework_pricing 7
REVOKE ALL ON digital_development_craft_reworks FROM PUBLIC;

-- source 0324_secondary_craft_rework_pricing 8
GRANT SELECT,INSERT,UPDATE ON digital_development_craft_reworks TO CURRENT_USER;

-- source 0324_secondary_craft_rework_pricing 9
CREATE FUNCTION guard_development_craft_rework_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'craft rework history cannot be removed' USING ERRCODE='23514'; END IF;
 IF ROW(NEW.rework_id,NEW.source_id,NEW.document_round,NEW.document_version,NEW.step_id,NEW.attempt,
  NEW.original_sample_fact_id,NEW.problem,NEW.quote_id,NEW.quote_row_id,NEW.original_decision_id,NEW.price_choice,NEW.created_by,NEW.created_at)
  IS DISTINCT FROM ROW(OLD.rework_id,OLD.source_id,OLD.document_round,OLD.document_version,OLD.step_id,OLD.attempt,
  OLD.original_sample_fact_id,OLD.problem,OLD.quote_id,OLD.quote_row_id,OLD.original_decision_id,OLD.price_choice,OLD.created_by,OLD.created_at)
  OR OLD.closed_at IS NOT NULL OR NEW.version<>OLD.version+1
  OR (OLD.task_id IS NOT NULL AND NEW.task_id IS DISTINCT FROM OLD.task_id)
  OR (OLD.price_restored_at IS NOT NULL AND (NEW.price_restored_at,NEW.price_restored_by) IS DISTINCT FROM (OLD.price_restored_at,OLD.price_restored_by))
 THEN RAISE EXCEPTION 'craft rework version or origin cannot be replaced' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;

-- source 0324_secondary_craft_rework_pricing 10
CREATE TRIGGER preserve_development_craft_rework_history BEFORE UPDATE OR DELETE ON digital_development_craft_reworks
 FOR EACH ROW EXECUTE FUNCTION guard_development_craft_rework_history();

-- source 0325_development_craft_handover 1
-- Existing independent/board documents retain their pre-change route.
ALTER TABLE digital_development_revision_sources ADD COLUMN board_only boolean NOT NULL DEFAULT false;

-- source 0325_development_craft_handover 2
ALTER TABLE digital_development_rounds ADD COLUMN board_only boolean NOT NULL DEFAULT false;

-- source 0325_development_craft_handover 3
-- Only a replacement for an unfinished original operation resumes its route.
ALTER TABLE digital_development_craft_reworks ADD COLUMN continuation_review_task_id uuid
 REFERENCES digital_production_tasks(task_id);

-- source 0325_development_craft_handover 4
CREATE FUNCTION guard_craft_rework_continuation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.continuation_review_task_id IS DISTINCT FROM OLD.continuation_review_task_id THEN
  RAISE EXCEPTION 'original craft continuation cannot be replaced' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;

-- source 0325_development_craft_handover 5
CREATE TRIGGER preserve_craft_rework_continuation BEFORE UPDATE OF continuation_review_task_id
 ON digital_development_craft_reworks FOR EACH ROW EXECUTE FUNCTION guard_craft_rework_continuation();

-- source 0325_development_craft_handover 7
ALTER TABLE digital_development_route_facts DROP CONSTRAINT digital_development_route_facts_kind_check,
 ADD CONSTRAINT digital_development_route_facts_kind_check CHECK(kind IN
 ('发工艺','工艺完成','工艺确认','转交车板','车板完成','洗前检查','洗水送出','洗水完成','尾查通过','尾查退回','最终设计确认','寄出','客户样板确认','定位图确认','补做完成',
  '工艺转交文员','工艺文员实收','工艺接收前退回'));

-- source 0325_development_craft_handover 8
ALTER TABLE digital_development_route_facts ADD CONSTRAINT development_craft_handover_exact_refs CHECK(
  CASE WHEN kind='工艺转交文员' THEN task_id IS NOT NULL AND payload ?& ARRAY['stepId','sampleFactId','reviewTaskId']
       WHEN kind IN ('工艺文员实收','工艺接收前退回') THEN task_id IS NOT NULL AND payload ?& ARRAY['stepId','sampleFactId','handoverFactId']
       ELSE true END);

-- source 0325_development_craft_handover 9
CREATE UNIQUE INDEX development_craft_one_sample_handoff ON digital_development_route_facts(source_id,(payload->>'sampleFactId'))
 WHERE kind='工艺转交文员';

-- source 0325_development_craft_handover 10
CREATE UNIQUE INDEX development_craft_one_handoff_outcome ON digital_development_route_facts(source_id,(payload->>'handoverFactId'))
 WHERE kind IN ('工艺文员实收','工艺接收前退回');

-- source 0326_development_print_sheets 1
CREATE TABLE digital_development_print_sheets (
  sheet_id uuid PRIMARY KEY,
  source_id uuid NOT NULL REFERENCES digital_production_sources(source_id),
  source_round integer NOT NULL CHECK (source_round > 0),
  source_document_version integer NOT NULL CHECK (source_document_version > 0),
  sheet_number integer NOT NULL CHECK (sheet_number > 0),
  saved_at timestamptz NOT NULL,
  saved_by uuid NOT NULL REFERENCES app_users(id),
  parent_sheet_id uuid,
  layout_version integer NOT NULL CHECK (layout_version = 1),
  print_snapshot jsonb NOT NULL,
  editable_layers jsonb NOT NULL,
  UNIQUE (source_id, sheet_number),
  UNIQUE (source_id, sheet_id),
  FOREIGN KEY (source_id, parent_sheet_id) REFERENCES digital_development_print_sheets(source_id, sheet_id),
  CHECK (parent_sheet_id IS DISTINCT FROM sheet_id)
);

-- source 0326_development_print_sheets 2
CREATE TABLE digital_development_print_sheet_files (
  sheet_id uuid NOT NULL REFERENCES digital_development_print_sheets(sheet_id),
  attachment_id uuid NOT NULL REFERENCES attachments(attachment_id),
  sha256 char(64) NOT NULL,
  PRIMARY KEY (sheet_id, attachment_id)
);

-- source 0326_development_print_sheets 3
CREATE INDEX digital_development_print_sheet_file_retention
  ON digital_development_print_sheet_files (attachment_id);

-- source 0326_development_print_sheets 4
REVOKE ALL ON digital_development_print_sheets, digital_development_print_sheet_files FROM PUBLIC;

-- source 0326_development_print_sheets 5
GRANT SELECT, INSERT ON digital_development_print_sheets, digital_development_print_sheet_files TO CURRENT_USER;

-- source 0326_development_print_sheets 6
CREATE FUNCTION prevent_development_print_sheet_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Saved development print sheets and their file references are immutable' USING ERRCODE = '55000';
END;
$$;

-- source 0326_development_print_sheets 7
CREATE TRIGGER development_print_sheet_immutable BEFORE UPDATE OR DELETE ON digital_development_print_sheets
FOR EACH ROW EXECUTE FUNCTION prevent_development_print_sheet_change();

-- source 0326_development_print_sheets 8
CREATE TRIGGER development_print_sheet_file_immutable BEFORE UPDATE OR DELETE ON digital_development_print_sheet_files
FOR EACH ROW EXECUTE FUNCTION prevent_development_print_sheet_change();

-- source 0327_factory_return_qc_photo_scope 1
-- Immutable origin of a not-yet-bound craft-return QC attachment.
-- Existing saved inspections still resolve images through their original QC facts.
CREATE TABLE digital_factory_qc_upload_scopes(
 attachment_id uuid PRIMARY KEY REFERENCES attachments(attachment_id) ON DELETE CASCADE,
 production_order_id uuid NOT NULL REFERENCES digital_production_orders(production_order_id),
 preparation_id uuid NOT NULL REFERENCES digital_factory_routes(preparation_id),
 step_ref uuid REFERENCES digital_timeline_craft_steps(step_id),
 return_fact_id uuid NOT NULL REFERENCES digital_factory_facts(fact_id),
 line_id uuid NOT NULL REFERENCES digital_production_po_lines(line_id),
 uploader_id uuid NOT NULL REFERENCES app_users(id),
 created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- source 0328_development_first_publish_numbering 1
-- Existing reservations keep their original identity and numbering policy.
ALTER TABLE digital_production_sources
 ADD COLUMN workbench_numbering_deferred boolean NOT NULL DEFAULT false,
 ADD CONSTRAINT digital_deferred_numbering_requires_workbench_draft
   CHECK (NOT workbench_numbering_deferred OR (workbench_generated_number AND draft_reserved IS TRUE));

-- source 0328_development_first_publish_numbering 2
CREATE OR REPLACE FUNCTION guard_digital_source_number_binding() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='UPDATE' AND OLD.workbench_generated_number AND OLD.draft_reserved IS TRUE
    AND OLD.design_style_no IS NULL AND NEW.design_style_no IS NOT NULL
    AND EXISTS (SELECT 1 FROM digital_design_code_registry r
      WHERE r.source_id=OLD.source_id AND r.code=NEW.design_style_no AND r.workbench_generated_number)
    AND EXISTS (SELECT 1 FROM digital_order_number_claims c
      WHERE c.source_id=OLD.source_id AND c.code_key=translate(NEW.design_style_no,'ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz')) THEN
   IF NOT OLD.workbench_numbering_deferred
      AND (to_jsonb(OLD)-'design_style_no')=(to_jsonb(NEW)-'design_style_no') THEN
     RETURN NEW;
   END IF;
   IF OLD.workbench_numbering_deferred AND OLD.customer_code IS NULL
      AND (to_jsonb(OLD)-ARRAY['design_style_no','customer_code'])=(to_jsonb(NEW)-ARRAY['design_style_no','customer_code'])
      AND EXISTS (SELECT 1 FROM digital_design_code_registry r
        WHERE r.source_id=OLD.source_id AND r.code=NEW.design_style_no AND r.created_by=OLD.created_by)
      AND EXISTS (SELECT 1 FROM digital_development_source_lifecycle l WHERE l.source_id=OLD.source_id AND l.is_draft)
      AND EXISTS (SELECT 1 FROM digital_development_documents d WHERE d.source_id=OLD.source_id AND d.status='draft'
        AND nullif(d.document#>>'{customerOrderDraft,order,customerCode}','') IS NOT DISTINCT FROM NEW.customer_code
        AND d.document#>>'{customerOrderDraft,order,designStyleNo}'='') THEN
     RETURN NEW;
   END IF;
 END IF;
 RAISE EXCEPTION 'production identity is immutable' USING ERRCODE='55000';
END;
$$;

-- source 0328_development_first_publish_numbering 3
CREATE FUNCTION require_deferred_number_first_publication() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.workbench_numbering_deferred AND OLD.design_style_no IS NULL AND NEW.design_style_no IS NOT NULL
   AND NOT EXISTS (
     SELECT 1 FROM digital_development_documents d
       LEFT JOIN digital_development_first_publications p USING (source_id)
       LEFT JOIN digital_development_preorder_publications pre USING (source_id)
     WHERE d.source_id=NEW.source_id AND
       ((p.source_id IS NOT NULL AND d.status='published') OR (pre.source_id IS NOT NULL AND d.version=pre.document_version))
       AND d.document#>>'{customerOrderDraft,order,designStyleNo}'=NEW.design_style_no
       AND nullif(d.document#>>'{customerOrderDraft,order,customerCode}','') IS NOT DISTINCT FROM NEW.customer_code
   ) THEN
   RAISE EXCEPTION 'deferred numbering must commit with its first native publication' USING ERRCODE='23514';
 END IF;
 RETURN NULL;
END;
$$;

-- source 0328_development_first_publish_numbering 4
CREATE CONSTRAINT TRIGGER digital_deferred_number_first_publication
 AFTER UPDATE ON digital_production_sources DEFERRABLE INITIALLY DEFERRED
 FOR EACH ROW EXECUTE FUNCTION require_deferred_number_first_publication();

-- source 0329_development_preorder_conversion 1
-- Preserve native preorders and the original technical publication. A conversion
-- adds current procurement evidence to the same source and never writes its clock.
CREATE OR REPLACE FUNCTION guard_workbench_preorder_publication() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM audit_events WHERE id=NEW.event_id AND action='digital_development_preorder_converted') THEN
  IF NOT EXISTS (
   SELECT 1 FROM digital_production_sources s
   JOIN digital_development_source_lifecycle lifecycle USING(source_id)
   JOIN digital_development_effective_documents d USING(source_id)
   LEFT JOIN LATERAL (
    SELECT dr.round_number,dr.document_version,dr.document
    FROM digital_development_effective_rounds dr WHERE dr.source_id=s.source_id
    ORDER BY dr.round_number DESC LIMIT 1
   ) r ON true
   JOIN audit_events a ON a.id=NEW.event_id
   JOIN digital_production_customers c ON c.code=NEW.document#>>'{customerOrderDraft,order,customerCode}'
   WHERE s.source_id=NEW.source_id AND s.design_style_no IS NOT NULL AND NOT lifecycle.is_draft AND d.status='published'
    AND c.enabled AND NEW.document#>>'{customerOrderDraft,order,productGroup}'=ANY(c.product_groups)
    AND (s.customer_code IS NULL OR s.customer_code=c.code)
    AND coalesce(nullif(coalesce(r.document,d.document)#>>'{customerOrderDraft,order,customerCode}',''),c.code)=c.code
    AND coalesce(r.document_version,d.version)=NEW.document_version
    AND coalesce(r.document,d.document)#>>'{customerOrderDraft,withOrder}' IS DISTINCT FROM 'true'
    AND NOT EXISTS(SELECT 1 FROM digital_development_revision_sources standalone WHERE standalone.source_id=s.source_id)
    AND NOT EXISTS(SELECT 1 FROM digital_production_orders o WHERE o.source_id=s.source_id)
    AND NOT EXISTS(SELECT 1 FROM digital_production_resource_lifecycle w WHERE w.resource_kind='source' AND w.resource_id=s.source_id AND w.state<>'active')
    AND a.entity_type='digital_production' AND a.entity_id=NEW.source_id::text
    AND a.after_state->'businessTime'=NEW.business_time AND a.after_state->>'roundNumber'=coalesce(r.round_number,1)::text
    AND a.after_state->>'documentVersion'=NEW.document_version::text AND a.after_state->>'recipientId'=NEW.recipient_id::text
    AND a.xmin::text=(txid_current()%4294967296)::text
    AND NEW.document#>>'{customerOrderDraft,withOrder}'='true'
    AND NEW.document#>>'{customerOrderDraft,stage}'='preorder'
    AND NEW.document#>>'{customerOrderDraft,order,designStyleNo}'=s.design_style_no
    AND coalesce(NEW.document#>>'{customerOrderDraft,order,temporaryStyleNo}','')=coalesce(s.temporary_style_no,'')
    AND NEW.document#>>'{customerOrderDraft,order,primaryMerchandiserId}'=NEW.recipient_id::text
    AND (NEW.document-'materials'-'customerOrderDraft'-'alternateSizeDraft')=(coalesce(r.document,d.document)-'materials'-'customerOrderDraft'-'alternateSizeDraft')
    AND jsonb_typeof(NEW.document->'materials')='array'
    AND coalesce((SELECT jsonb_agg(m ORDER BY pos) FROM jsonb_array_elements(NEW.document->'materials') WITH ORDINALITY AS rows(m,pos)
                  WHERE m->>'category'='辅料'),'[]'::jsonb)
      =coalesce((SELECT jsonb_agg(m ORDER BY pos) FROM jsonb_array_elements(coalesce(r.document,d.document)->'materials') WITH ORDINALITY AS rows(m,pos)
                 WHERE m->>'category'='辅料'),'[]'::jsonb)
  ) OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(NEW.document->'materials') m WHERE m->>'category' IN ('主布','配布'))
    OR EXISTS(SELECT 1 FROM jsonb_array_elements(NEW.document->'materials') m
              GROUP BY m->>'materialId' HAVING m->>'materialId' IS NULL OR count(*)>1)
  THEN
   RAISE EXCEPTION 'preorder conversion needs the same current published source, document and conversion event' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END IF;
 IF NOT EXISTS (
  SELECT 1 FROM digital_production_sources s
  JOIN digital_development_documents d USING(source_id)
  JOIN digital_development_source_lifecycle lifecycle USING(source_id)
  JOIN audit_events a ON a.id=NEW.event_id
  WHERE s.source_id=NEW.source_id AND s.workbench_generated_number AND s.design_style_no IS NOT NULL
   AND lifecycle.is_draft AND d.status='draft' AND d.version=NEW.document_version AND d.document=NEW.document
   AND d.document->'customerOrderDraft'->>'withOrder'='true' AND d.document->'customerOrderDraft'->>'stage'='preorder'
   AND d.document#>>'{customerOrderDraft,order,primaryMerchandiserId}'=NEW.recipient_id::text
   AND a.action='digital_development_preorder_published' AND a.entity_type='digital_production'
   AND a.entity_id=NEW.source_id::text AND a.after_state->'businessTime'=NEW.business_time
   AND a.xmin::text=(txid_current()%4294967296)::text
 ) THEN
  RAISE EXCEPTION 'preorder publication needs its current native document and event' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END;
$$;

-- source 0329_development_preorder_conversion 2
CREATE OR REPLACE FUNCTION guard_workbench_preorder_publication_handover() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE conversion boolean;
BEGIN
 SELECT a.action='digital_development_preorder_converted' INTO conversion FROM audit_events a WHERE a.id=NEW.event_id;
 IF NOT EXISTS (
  SELECT 1 FROM digital_preparation_material_versions h
  WHERE h.resource_kind='source' AND h.resource_id=NEW.source_id AND h.kind='design_handover'
   AND h.scope_ref='whole' AND h.state='ready'
   AND (NOT conversion AND h.version=1 OR conversion AND h.version=(
    SELECT max(current.version) FROM digital_preparation_material_versions current WHERE current.record_id=h.record_id))
   AND (NOT conversion OR h.body->'investmentScopeBasis'->'materialIds' @> (
    SELECT jsonb_agg(m->'materialId') FROM jsonb_array_elements(NEW.document->'materials') m WHERE m->>'category' IN ('主布','配布')
   ))
   AND (NOT conversion OR (SELECT jsonb_agg(m->>'materialId' ORDER BY m->>'materialId') FROM jsonb_array_elements(h.body->'handoverMaterials') m)
      =(SELECT jsonb_agg(m->>'materialId' ORDER BY m->>'materialId') FROM jsonb_array_elements(NEW.document->'materials') m))
   AND h.body->>'sourceDocumentVersion'=NEW.document_version::text AND h.body->>'recipientId'=NEW.recipient_id::text
   AND h.body->'investmentScopeBasis'->>'preorder'='true'
   AND h.xmin::text=(txid_current()%4294967296)::text
 ) THEN
  RAISE EXCEPTION 'preorder publication requires its first native material handover' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END;
$$;

-- source 0330_development_same_order_board_brief 1
ALTER TABLE digital_development_rounds ADD COLUMN board_brief jsonb;

-- source 0330_development_same_order_board_brief 2
-- The original check still applies to every existing or legacy publication.
-- The new mode cannot be represented by an invented customer comment.
ALTER TABLE digital_development_rounds
 DROP CONSTRAINT digital_development_rounds_check1,
 ADD CONSTRAINT digital_development_rounds_publication_explanation CHECK (
  (board_brief IS NULL AND (
   (origin='内部发现' AND length(btrim(internal_problem))>0 AND customer_comment='') OR
   (origin<>'内部发现' AND length(btrim(customer_comment))>0 AND internal_problem='')
  )) OR (board_brief IS NOT NULL AND board_only AND origin='客户新增要求'
   AND customer_comment='' AND internal_problem='' AND return_task_id IS NULL
   AND COALESCE(CASE WHEN jsonb_typeof(board_brief)='object'
     AND board_brief ?& array['basisVersion','note','references','uploads']
     AND jsonb_typeof(board_brief->'basisVersion')='number'
     AND jsonb_typeof(board_brief->'note')='string'
     AND jsonb_typeof(board_brief->'references')='array'
     AND jsonb_typeof(board_brief->'uploads')='array'
    THEN board_brief->>'basisVersion' ~ '^[1-9][0-9]*$'
     AND (board_brief->>'basisVersion')::numeric=document_version-1
     AND char_length(board_brief->>'note')<=4000
     AND (length(btrim(board_brief->>'note'))>0 OR jsonb_array_length(board_brief->'references')>0 OR jsonb_array_length(board_brief->'uploads')>0)
    ELSE false END,false)
  )
 );
