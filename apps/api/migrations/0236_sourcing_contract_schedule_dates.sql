-- Same-factory schedule revisions never expose a document before publication.
CREATE TABLE sourcing_contract_schedule_changes (
  schedule_change_id uuid PRIMARY KEY,
  sourcing_case_id uuid NOT NULL REFERENCES sourcing_cases(sourcing_case_id),
  base_document_id uuid NOT NULL REFERENCES sourcing_contract_documents(sourcing_contract_document_id),
  base_fingerprint char(64) NOT NULL CHECK(base_fingerprint ~ '^[0-9a-f]{64}$'),
  reserved_document_id uuid NOT NULL UNIQUE,
  reserved_number text NOT NULL UNIQUE CHECK(reserved_number ~ '^DX-WF-[0-9]{8}-[0-9]{6}$'),
  send_on date,
  deliver_on date,
  old_content jsonb NOT NULL,
  content jsonb NOT NULL,
  reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 500),
  requested_by uuid NOT NULL REFERENCES app_users(id),
  request_event_id uuid NOT NULL UNIQUE REFERENCES operation_events(event_id),
  attempt_id uuid NOT NULL,
  attempt_started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  status text NOT NULL DEFAULT 'generating' CHECK(status IN ('generating','failed','cancelled','invalidated','published')),
  effective_at timestamptz,
  publish_event_id uuid UNIQUE REFERENCES operation_events(event_id),
  CHECK (send_on IS NOT NULL OR deliver_on IS NOT NULL),
  CHECK ((status='published')=(effective_at IS NOT NULL AND publish_event_id IS NOT NULL))
);
CREATE INDEX sourcing_schedule_case_idx ON sourcing_contract_schedule_changes(sourcing_case_id,attempt_started_at DESC);
CREATE UNIQUE INDEX sourcing_schedule_one_pending ON sourcing_contract_schedule_changes(sourcing_case_id)
  WHERE status IN ('generating','failed');
CREATE TRIGGER sourcing_schedule_no_delete BEFORE DELETE ON sourcing_contract_schedule_changes
  FOR EACH ROW EXECUTE FUNCTION reject_operation_event_mutation();
CREATE TRIGGER sourcing_schedule_no_truncate BEFORE TRUNCATE ON sourcing_contract_schedule_changes
  FOR EACH STATEMENT EXECUTE FUNCTION reject_operation_event_mutation();

CREATE FUNCTION sourcing_contract_business_date(value text, fallback_date date DEFAULT NULL)
RETURNS date LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN
  IF value IS NULL OR value !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN RETURN fallback_date; END IF;
  RETURN value::date;
EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN RETURN fallback_date;
END $$;

CREATE FUNCTION sourcing_effective_send_date(case_id uuid, fallback_date date, at_time timestamptz DEFAULT NULL)
RETURNS date LANGUAGE sql STABLE AS $$
  SELECT sourcing_contract_business_date((SELECT COALESCE(content.content->>'estimatedCutPieceSendDate', document.approval_snapshot->>'estimatedCutPieceSendDate')
    FROM sourcing_contract_documents document LEFT JOIN sourcing_contract_content_overrides content USING(sourcing_contract_document_id)
    WHERE document.sourcing_case_id=case_id AND (at_time IS NULL OR document.prepared_at<=at_time)
    ORDER BY document.contract_version DESC LIMIT 1),fallback_date)
$$;

CREATE FUNCTION sourcing_schedule_has_open_conflict(case_id uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS(SELECT 1 FROM sourcing_factory_change_requests request
    WHERE request.sourcing_case_id=case_id
      AND NOT EXISTS(SELECT 1 FROM sourcing_decisions d WHERE d.source_change_request_id=request.factory_change_request_id)
      AND NOT EXISTS(SELECT 1 FROM sourcing_factory_change_decisions r WHERE r.factory_change_request_id=request.factory_change_request_id AND r.decision='rejected'))
    OR EXISTS(SELECT 1 FROM sourcing_price_reapplications request WHERE request.sourcing_case_id=case_id
      AND NOT EXISTS(SELECT 1 FROM sourcing_price_reviews review WHERE review.price_request_id=request.price_request_id))
$$;

-- The frozen legacy render input matches loadContractContent; existing manual snapshots
-- are used byte-for-field, not rebuilt from current supplier, style or template data.
CREATE FUNCTION sourcing_schedule_original_content(document_id uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT COALESCE(override.content,jsonb_build_object(
    'contractNumber',d.contract_number,'contractDate',to_char(COALESCE((d.approval_snapshot->>'approvedAt')::timestamptz,d.prepared_at) AT TIME ZONE 'Asia/Shanghai','YYYY-MM-DD'),
    'partyAName',t.party_a_name,'partyAAddress',COALESCE(t.party_a_address,'历史未维护'),'signingPlace',t.signing_place,
    'partyBName',COALESCE(NULLIF(basis.data->>'contractEntityName',''),d.approval_snapshot->>'supplierName',''),
    'partyBAddress',COALESCE(basis.data->>'address',''),'partyBRepresentative',COALESCE(basis.data->>'partyBRepresentative',''),
    'payeeName',COALESCE(basis.data->>'payeeName',''),'bankAccount',COALESCE(basis.data->>'bankAccount',''),'bankName',COALESCE(basis.data->>'bankName',''),
    'gender',COALESCE(d.approval_snapshot->>'gender','历史未维护'),'styleName',COALESCE(d.approval_snapshot->>'styleName','历史未维护'),
    'estimatedCutPieceSendDate',COALESCE(d.approval_snapshot->>'estimatedCutPieceSendDate','未维护'),
    'deliveryDate',COALESCE(d.approval_snapshot->>'deliveryDate','未维护'),
    'processes',COALESCE(d.approval_snapshot->'processes','[]'::jsonb),
    'lines',COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'position',(line.value->>'position')::integer,'styleNo',COALESCE(line.value->>'styleNo',''),
      'alternateStyleNo',NULLIF(line.value->>'alternateStyleNo',''),'color',NULLIF(line.value->>'color',''),
      'quantity',(line.value->>'quantity')::integer,'unitPrice',line.value->>'unitPrice','totalAmount',line.value->>'totalAmount')
      || CASE WHEN jsonb_typeof(line.value->'imageAttachmentId')='string' THEN jsonb_build_object('imageAttachmentId',line.value->>'imageAttachmentId')
        || CASE WHEN jsonb_typeof(line.value->'imageSha256')='string' THEN jsonb_build_object('imageSha256',line.value->>'imageSha256') ELSE '{}'::jsonb END
      ELSE '{}'::jsonb END ORDER BY line.ordinality)
      FROM jsonb_array_elements(COALESCE(d.approval_snapshot->'lines','[]'::jsonb)) WITH ORDINALITY line(value,ordinality)),'[]'::jsonb),
    'totalQuantity',(d.approval_snapshot->>'quantity')::integer,'totalAmount',d.approval_snapshot->>'totalAmount','terms',t.terms))
  FROM sourcing_contract_documents d JOIN sourcing_contract_template_versions t USING(template_version)
  LEFT JOIN sourcing_contract_content_overrides override USING(sourcing_contract_document_id)
  CROSS JOIN LATERAL (SELECT d.approval_snapshot || COALESCE((SELECT jsonb_object_agg(field_name,field_value)
    FROM sourcing_contract_supplements WHERE sourcing_contract_document_id=d.sourcing_contract_document_id),'{}'::jsonb) AS data) basis
  WHERE d.sourcing_contract_document_id=document_id
$$;

CREATE FUNCTION sourcing_schedule_basis_current(case_id uuid, document_id uuid, fingerprint text)
RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS(SELECT 1 FROM sourcing_contract_documents d JOIN sourcing_cases s USING(sourcing_case_id)
    JOIN sourcing_approval_snapshots approval ON approval.sourcing_approval_snapshot_id=d.sourcing_approval_snapshot_id
      AND approval.sourcing_decision_id=d.sourcing_decision_id AND approval.sourcing_case_id=s.sourcing_case_id
    WHERE d.sourcing_case_id=case_id AND d.sourcing_contract_document_id=document_id AND s.deleted_at IS NULL
      AND d.status='ready' AND d.snapshot_fingerprint=fingerprint AND d.pdf_attachment_id IS NOT NULL
      AND d.sourcing_decision_id=(SELECT latest.sourcing_decision_id FROM sourcing_decisions latest
        WHERE latest.sourcing_case_id=case_id ORDER BY latest.decision_version DESC LIMIT 1)
      AND NOT EXISTS(SELECT 1 FROM sourcing_contract_documents newer WHERE newer.sourcing_case_id=case_id AND newer.contract_version>d.contract_version)
      AND NOT EXISTS(SELECT 1 FROM sourcing_finance_reconciliations finance WHERE finance.sourcing_contract_document_id=document_id))
    AND NOT sourcing_schedule_has_open_conflict(case_id)
$$;

CREATE FUNCTION sourcing_schedule_actor_can_write(actor_id uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT todo_user_has_direct_role(actor_id,'production_management','sourcing:decision:record')
    AND member_module_can_write(actor_id,'sourcing')
    AND EXISTS (SELECT 1 FROM user_role_assignments a WHERE a.user_id=actor_id
      AND a.role_code='production_management' AND a.revoked_at IS NULL)
$$;

CREATE FUNCTION guard_sourcing_schedule_record() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE event operation_events%ROWTYPE; expected jsonb; expected_send date; expected_delivery date;
BEGIN
  PERFORM 1 FROM sourcing_cases WHERE sourcing_case_id=NEW.sourcing_case_id FOR UPDATE;
  IF TG_OP='UPDATE' THEN
    IF (to_jsonb(NEW)-ARRAY['attempt_id','attempt_started_at','status','effective_at','publish_event_id'])
      IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['attempt_id','attempt_started_at','status','effective_at','publish_event_id'])
      OR OLD.status NOT IN ('generating','failed')
      OR NEW.status='generating' AND (NEW.attempt_id=OLD.attempt_id OR
        (OLD.status='generating' AND OLD.attempt_started_at>clock_timestamp()-interval '5 minutes'))
      OR NEW.status<>'generating' AND (NEW.attempt_id,NEW.attempt_started_at) IS DISTINCT FROM (OLD.attempt_id,OLD.attempt_started_at)
      OR NEW.status IN ('failed','published') AND OLD.status<>'generating'
    THEN RAISE EXCEPTION 'invalid schedule attempt transition' USING ERRCODE='23514'; END IF;
    IF NEW.status='published' AND NOT EXISTS(SELECT 1 FROM operation_events e JOIN sourcing_contract_documents d
      ON d.sourcing_contract_document_id=NEW.reserved_document_id AND d.status='ready'
      WHERE e.event_id=NEW.publish_event_id AND e.action='sourcing.contract.schedule.publish'
        AND e.entity_type='sourcing_case' AND e.entity_id=NEW.sourcing_case_id::text
        AND e.after_state->>'scheduleId'=NEW.schedule_change_id::text AND d.generated_at=NEW.effective_at)
    THEN RAISE EXCEPTION 'schedule publication requires ready contract and audit' USING ERRCODE='42501'; END IF;
    RETURN NEW;
  END IF;
  SELECT * INTO event FROM operation_events WHERE event_id=NEW.request_event_id;
  expected := sourcing_schedule_original_content(NEW.base_document_id);
  expected_send:=COALESCE(NEW.send_on,sourcing_contract_business_date(expected->>'estimatedCutPieceSendDate'));
  expected_delivery:=COALESCE(NEW.deliver_on,sourcing_contract_business_date(expected->>'deliveryDate'));
  IF NEW.status<>'generating' OR event.event_id IS NULL OR event.action<>'sourcing.contract.schedule.request'
    OR event.entity_type<>'sourcing_case' OR event.entity_id<>NEW.sourcing_case_id::text OR event.actor_id<>NEW.requested_by
    OR NOT event.actor_roles @> ARRAY['production_management']::text[] OR event.authorization_capability<>'sourcing:decision:record'
    OR event.reason IS DISTINCT FROM NEW.reason OR event.before_state->>'documentId' IS DISTINCT FROM NEW.base_document_id::text
    OR event.after_state->>'scheduleId' IS DISTINCT FROM NEW.schedule_change_id::text
    OR NOT sourcing_schedule_actor_can_write(NEW.requested_by)
    OR NOT sourcing_schedule_basis_current(NEW.sourcing_case_id,NEW.base_document_id,NEW.base_fingerprint)
    OR expected IS NULL OR NEW.old_content IS DISTINCT FROM expected OR expected_send>expected_delivery
    OR (expected_send,expected_delivery) IS NOT DISTINCT FROM (sourcing_contract_business_date(expected->>'estimatedCutPieceSendDate'),sourcing_contract_business_date(expected->>'deliveryDate'))
    OR NEW.content IS DISTINCT FROM (expected || jsonb_build_object('contractNumber',NEW.reserved_number)
      || CASE WHEN NEW.send_on IS NOT NULL THEN jsonb_build_object('estimatedCutPieceSendDate',NEW.send_on::text) ELSE '{}'::jsonb END
      || CASE WHEN NEW.deliver_on IS NOT NULL THEN jsonb_build_object('deliveryDate',NEW.deliver_on::text) ELSE '{}'::jsonb END)
  THEN RAISE EXCEPTION 'schedule dates require authorized unchanged current contract content' USING ERRCODE='42501'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER sourcing_schedule_guard BEFORE INSERT OR UPDATE ON sourcing_contract_schedule_changes
  FOR EACH ROW EXECUTE FUNCTION guard_sourcing_schedule_record();

-- Under the same order lock, only a successful finance insert invalidates a pending
-- attempt. A later statement failure rolls both facts back.
CREATE FUNCTION invalidate_sourcing_schedule_after_finance() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE sourcing_contract_schedule_changes SET status='invalidated'
  WHERE sourcing_case_id=NEW.sourcing_case_id AND base_document_id=NEW.sourcing_contract_document_id AND status IN ('generating','failed');
  RETURN NEW;
END $$;
CREATE TRIGGER sourcing_finance_invalidates_schedule AFTER INSERT ON sourcing_finance_reconciliations
  FOR EACH ROW EXECUTE FUNCTION invalidate_sourcing_schedule_after_finance();

-- Extend only the specific contract-revision paths; preserve other modes.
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
    OR NEW.template_version<>(SELECT max(template_version) FROM sourcing_contract_template_versions WHERE effective_from<=CURRENT_TIMESTAMP)
    OR (event.after_state->>'templateVersion')::integer IS DISTINCT FROM NEW.template_version
    OR (NEW.approval_snapshot-fields) IS DISTINCT FROM (previous.approval_snapshot-fields)
  THEN RAISE EXCEPTION 'supplier refresh requires authorized unchanged contract and audit' USING ERRCODE='42501'; END IF;
  RETURN NEW;
END $$;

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

CREATE OR REPLACE FUNCTION guard_sourcing_price_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE decision sourcing_decisions%ROWTYPE; basis sourcing_approval_snapshots%ROWTYPE; document_id uuid;
BEGIN
  SELECT * INTO decision FROM sourcing_decisions WHERE sourcing_decision_id=NEW.sourcing_decision_id;
  IF decision.source_type<>'price_reapplication' THEN RETURN NEW; END IF;
  SELECT approved.* INTO basis FROM sourcing_price_reapplications request JOIN sourcing_approval_snapshots approved ON approved.sourcing_decision_id=request.base_decision_id
    WHERE request.price_request_id=decision.source_price_request_id;
  SELECT base_document_id INTO document_id FROM sourcing_price_reapplications WHERE price_request_id=decision.source_price_request_id;
  IF (NEW.sourcing_case_id,NEW.supplier_id,NEW.supplier_code_snapshot,NEW.supplier_name_snapshot,NEW.supplier_address,NEW.contract_entity_name,
      NEW.party_b_representative,NEW.payee_name,NEW.bank_account,NEW.bank_name,NEW.quantity,NEW.daxing_unit_price,NEW.estimated_cut_piece_send_date,NEW.processes,NEW.gender,NEW.style_name_snapshot)
    IS DISTINCT FROM (basis.sourcing_case_id,basis.supplier_id,basis.supplier_code_snapshot,basis.supplier_name_snapshot,COALESCE(sourcing_price_contract_field(document_id,'address'),basis.supplier_address),COALESCE(sourcing_price_contract_field(document_id,'contractEntityName'),basis.contract_entity_name),
      COALESCE(sourcing_price_contract_field(document_id,'partyBRepresentative'),basis.party_b_representative),COALESCE(sourcing_price_contract_field(document_id,'payeeName'),basis.payee_name),COALESCE(sourcing_price_contract_field(document_id,'bankAccount'),basis.bank_account),COALESCE(sourcing_price_contract_field(document_id,'bankName'),basis.bank_name),basis.quantity,basis.daxing_unit_price,sourcing_effective_send_date(NEW.sourcing_case_id,basis.estimated_cut_piece_send_date),basis.processes,basis.gender,basis.style_name_snapshot)
    OR NEW.delivery_date IS DISTINCT FROM sourcing_effective_delivery_date(NEW.sourcing_case_id,basis.delivery_date)
    OR NEW.total_amount<>decision.total_amount OR NEW.decision_version<>decision.decision_version
    OR NEW.operation_event_id<>decision.operation_event_id OR NEW.approved_by<>decision.decided_by OR NEW.request_id<>decision.request_id THEN
    RAISE EXCEPTION 'price approval must preserve the approved non-price contract basis' USING ERRCODE='55000';
  END IF;
  RETURN NEW;
END $$;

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

  IF NEW.business_action IN ('returned_to_merchandiser','correction_submitted') THEN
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
      IF NEW.from_status<>'pending_merchandiser_correction' OR NEW.to_status<>'pending_ie_quote'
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

-- The staging PDF has no business download binding until this transaction.
CREATE FUNCTION check_sourcing_schedule_publication() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS(SELECT 1 FROM sourcing_contract_schedule_changes change WHERE change.reserved_document_id=NEW.sourcing_contract_document_id)
    AND NOT EXISTS(SELECT 1 FROM sourcing_contract_schedule_changes change
      JOIN sourcing_contract_documents document ON document.sourcing_contract_document_id=change.reserved_document_id
      JOIN sourcing_contract_content_overrides content ON content.sourcing_contract_document_id=document.sourcing_contract_document_id
      JOIN attachments pdf ON pdf.attachment_id=document.pdf_attachment_id
      WHERE document.sourcing_contract_document_id=NEW.sourcing_contract_document_id AND document.status='ready'
        AND change.status='published' AND change.publish_event_id=document.information_refresh_event_id
        AND content.content=change.content AND content.operation_event_id=change.publish_event_id
        AND change.effective_at=document.prepared_at AND change.effective_at=document.generated_at
        AND pdf.status='ready' AND pdf.mime_type='application/pdf' AND pdf.entity_type='sourcing_contract_document'
        AND pdf.entity_id=document.sourcing_contract_document_id::text AND pdf.sha256=document.pdf_sha256
        AND pdf.original_filename=change.reserved_number||'.pdf')
  THEN RAISE EXCEPTION 'schedule may not expose partially published contract' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE CONSTRAINT TRIGGER sourcing_schedule_contract_atomic AFTER INSERT ON sourcing_contract_documents
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_sourcing_schedule_publication();

CREATE FUNCTION sourcing_schedule_return_basis(document_id uuid)
RETURNS TABLE(schedule_change_id uuid, reserved_document_id uuid, publish_event_id uuid, effective_at timestamptz)
LANGUAGE sql STABLE AS $$
  WITH RECURSIVE lineage AS (
    SELECT d.sourcing_contract_document_id,d.revision_of,d.sourcing_decision_id,0 AS depth
    FROM sourcing_contract_documents d WHERE d.sourcing_contract_document_id=document_id
    UNION ALL
    SELECT prior.sourcing_contract_document_id,prior.revision_of,prior.sourcing_decision_id,lineage.depth+1
    FROM lineage JOIN sourcing_contract_documents prior ON prior.sourcing_contract_document_id=lineage.revision_of
      AND prior.sourcing_decision_id=lineage.sourcing_decision_id
  )
  SELECT schedule.schedule_change_id,schedule.reserved_document_id,schedule.publish_event_id,schedule.effective_at
  FROM lineage JOIN sourcing_contract_schedule_changes schedule ON schedule.reserved_document_id=lineage.sourcing_contract_document_id
  WHERE schedule.status='published' ORDER BY lineage.depth LIMIT 1
$$;

CREATE OR REPLACE FUNCTION sourcing_contract_return_facts(case_id uuid)
RETURNS TABLE(sourcing_case_id uuid,contract_return_monitor_enabled boolean,contract_return_catchup boolean,
  contract_generated_at timestamptz,contract_return_due_at timestamptz,contract_returned_at timestamptz,
  contract_return_uploaded_by uuid,contract_return_latest_uploaded_by uuid,return_cycle_id uuid)
LANGUAGE sql STABLE AS $$
  SELECT source.sourcing_case_id,
    CASE WHEN schedule.schedule_change_id IS NOT NULL OR cycle.sourcing_approval_snapshot_id IS NOT NULL THEN true ELSE COALESCE(legacy.contract_return_monitor_enabled,false) END,
    COALESCE(legacy.contract_return_catchup,false),
    COALESCE(schedule.effective_at,CASE WHEN cycle.sourcing_approval_snapshot_id IS NOT NULL THEN cycle.generated_at ELSE legacy.contract_generated_at END),
    COALESCE(sourcing_contract_return_add_hours(schedule.effective_at,48),CASE WHEN cycle.sourcing_approval_snapshot_id IS NOT NULL THEN cycle.due_at ELSE legacy.contract_return_due_at END),
    CASE WHEN schedule.schedule_change_id IS NOT NULL OR cycle.sourcing_approval_snapshot_id IS NOT NULL THEN signed.submitted_at ELSE legacy.contract_returned_at END,
    CASE WHEN schedule.schedule_change_id IS NOT NULL OR cycle.sourcing_approval_snapshot_id IS NOT NULL THEN signed.submitted_by ELSE legacy.contract_return_uploaded_by END,
    CASE WHEN schedule.schedule_change_id IS NOT NULL OR cycle.sourcing_approval_snapshot_id IS NOT NULL THEN signed.submitted_by ELSE legacy.contract_return_latest_uploaded_by END,
    COALESCE(schedule.reserved_document_id,cycle.sourcing_approval_snapshot_id)
  FROM sourcing_cases source
  LEFT JOIN sourcing_contract_return_monitors legacy ON legacy.sourcing_case_id=source.sourcing_case_id
  LEFT JOIN LATERAL (SELECT d.sourcing_contract_document_id,d.sourcing_approval_snapshot_id FROM sourcing_contract_documents d
    WHERE d.sourcing_case_id=source.sourcing_case_id ORDER BY d.contract_version DESC LIMIT 1) current_document ON true
  LEFT JOIN LATERAL sourcing_schedule_return_basis(current_document.sourcing_contract_document_id) schedule ON true
  LEFT JOIN sourcing_contract_return_cycles cycle ON cycle.sourcing_approval_snapshot_id=current_document.sourcing_approval_snapshot_id
  LEFT JOIN LATERAL (SELECT submission.submitted_at,submission.submitted_by
    FROM sourcing_contract_return_submissions submission
    JOIN sourcing_contract_documents d ON d.sourcing_contract_document_id=submission.sourcing_contract_document_id
    WHERE (CASE WHEN schedule.schedule_change_id IS NOT NULL
      THEN d.sourcing_contract_document_id=current_document.sourcing_contract_document_id
      ELSE d.sourcing_approval_snapshot_id=cycle.sourcing_approval_snapshot_id END)
      AND EXISTS(SELECT 1 FROM sourcing_contract_return_attachments link JOIN attachments file USING(attachment_id)
        WHERE link.submission_id=submission.submission_id AND file.status='ready')
    ORDER BY submission.submitted_at,submission.revision LIMIT 1) signed ON true
  WHERE source.sourcing_case_id=case_id
$$;
