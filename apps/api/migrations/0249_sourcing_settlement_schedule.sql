-- Keep execution identity (quantity) separate from the last approved price
-- in that execution. Returning to a supplier starts another execution.
ALTER TABLE sourcing_finance_reconciliations ADD COLUMN approved_lines jsonb;

CREATE FUNCTION sourcing_execution_settlements(case_id uuid)
RETURNS TABLE(execution_id uuid, approved_id uuid, decision_version integer, supplier_id uuid,
 supplier_code text, supplier_name text, quantity integer, unit_price numeric, total_amount numeric,
 document_id uuid, contract_version integer, contract_fingerprint text, contract_number text,
 pdf_attachment_id uuid, status text, lines jsonb, current_factory boolean)
LANGUAGE sql STABLE AS $$
 SELECT p.sourcing_decision_id, price.sourcing_decision_id, price.decision_version,
   a.supplier_id, a.supplier_code_snapshot, a.supplier_name_snapshot, p.quantity, price.unit_price, amounts.total,
   d.sourcing_contract_document_id, d.contract_version, d.snapshot_fingerprint,
   sourcing_contract_display_number(d.sourcing_contract_document_id,d.contract_number), d.pdf_attachment_id, d.status,
   CASE WHEN amounts.valid AND amounts.units=p.quantity THEN amounts.rows END,
   NOT EXISTS(SELECT 1 FROM sourcing_production_factory_transfers next
     WHERE next.production_order_id=p.production_order_id AND next.from_decision_id=p.sourcing_decision_id)
 FROM sourcing_production_factory_orders p
 JOIN LATERAL (
   SELECT decision.* FROM sourcing_decisions decision
   WHERE decision.sourcing_case_id=case_id AND decision.supplier_id=p.supplier_id
     AND decision.decision_version>=p.decision_version
     AND sourcing_factory_execution_basis(case_id,decision.sourcing_decision_id)=p.sourcing_decision_id
   ORDER BY decision.decision_version DESC LIMIT 1
 ) price ON true
 JOIN sourcing_approval_snapshots a ON a.sourcing_decision_id=price.sourcing_decision_id
 LEFT JOIN LATERAL (
   SELECT doc.* FROM sourcing_contract_documents doc WHERE doc.sourcing_approval_snapshot_id=a.sourcing_approval_snapshot_id
   ORDER BY doc.contract_version DESC LIMIT 1
 ) d ON true
 CROSS JOIN LATERAL (
   SELECT bool_and(l.position IS NOT NULL AND x.quantity<=l.quantity) AS valid,
     sum(x.quantity) units, sum(round(l.unit_price*x.quantity,2)) total,
     jsonb_agg(jsonb_build_object('position',l.position,'styleNo',l.style_no,'color',l.color,
       'quantity',x.quantity,'unitPrice',l.unit_price::text,'totalAmount',round(l.unit_price*x.quantity,2)::text)
       ORDER BY x.position) AS rows
   FROM sourcing_factory_execution_lines(p.production_order_id,p.sourcing_decision_id) x
   LEFT JOIN sourcing_approval_snapshot_lines l ON l.sourcing_approval_snapshot_id=a.sourcing_approval_snapshot_id AND l.position=x.position
   WHERE x.quantity>0
 ) amounts
 WHERE p.sourcing_case_id=case_id AND p.quantity>0
   AND EXISTS(SELECT 1 FROM sourcing_production_factory_transfers t WHERE t.production_order_id=p.production_order_id)
   AND EXISTS(SELECT 1 FROM sourcing_cases c WHERE c.sourcing_case_id=case_id AND c.deleted_at IS NULL)
 ORDER BY p.decision_version
$$;


CREATE OR REPLACE FUNCTION guard_sourcing_reconciliation_insert()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  source_decision sourcing_decisions%ROWTYPE;
  source_approval sourcing_approval_snapshots%ROWTYPE;
  source_contract sourcing_contract_documents%ROWTYPE;
  previous_version integer;
  expected_action text; factory record; audit operation_events%ROWTYPE;
BEGIN
  PERFORM 1 FROM sourcing_cases
  WHERE sourcing_case_id=NEW.sourcing_case_id FOR UPDATE;
  IF NEW.factory_decision_id IS NOT NULL THEN
    SELECT * INTO factory FROM sourcing_execution_settlements(NEW.sourcing_case_id)
      WHERE execution_id=NEW.factory_decision_id AND NOT current_factory;
    IF NOT FOUND OR factory.lines IS NULL THEN
      RAISE EXCEPTION 'no complete retained factory allocation' USING ERRCODE='23514';
    END IF;
    NEW.approved_lines:=factory.lines;
    SELECT COALESCE(max(reconciliation_version),0) INTO previous_version FROM sourcing_finance_reconciliations WHERE sourcing_case_id=NEW.sourcing_case_id;
    SELECT * INTO audit FROM operation_events WHERE event_id=NEW.operation_event_id;
    expected_action:=CASE NEW.result WHEN 'match' THEN 'sourcing.finance.matched' ELSE 'sourcing.finance.difference' END;
    IF NEW.sourcing_decision_id IS DISTINCT FROM factory.approved_id OR NEW.reconciliation_version<>previous_version+1
     OR NEW.sourcing_contract_document_id IS DISTINCT FROM factory.document_id OR factory.status IS DISTINCT FROM 'ready'
     OR factory.pdf_attachment_id IS NULL OR NEW.contract_version<>factory.contract_version OR NEW.contract_fingerprint<>factory.contract_fingerprint
     OR NEW.actual_supplier_id<>factory.supplier_id OR NEW.actual_supplier_code_snapshot<>factory.supplier_code OR NEW.actual_supplier_name_snapshot<>factory.supplier_name
     OR NEW.actual_unit_price<>factory.unit_price OR NEW.actual_quantity<>factory.quantity OR NEW.actual_total_amount<>factory.total_amount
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

  SELECT jsonb_agg(jsonb_build_object('position',l.position,'styleNo',l.style_no,'color',l.color,
    'quantity',l.quantity,'unitPrice',l.unit_price::text,'totalAmount',l.total_amount::text) ORDER BY l.position)
    INTO NEW.approved_lines FROM sourcing_approval_snapshot_lines l
    WHERE l.sourcing_approval_snapshot_id=source_approval.sourcing_approval_snapshot_id;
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

CREATE OR REPLACE FUNCTION guard_sourcing_current_contract() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM sourcing_cases WHERE sourcing_case_id=NEW.sourcing_case_id FOR UPDATE;
  IF TG_TABLE_NAME='sourcing_finance_reconciliations' AND to_jsonb(NEW)->>'factory_decision_id' IS NOT NULL THEN
    IF NEW.sourcing_contract_document_id IS DISTINCT FROM (SELECT document_id
      FROM sourcing_execution_settlements(NEW.sourcing_case_id)
      WHERE execution_id=(to_jsonb(NEW)->>'factory_decision_id')::uuid AND NOT current_factory)
    THEN RAISE EXCEPTION 'factory reconciliation requires its latest contract revision' USING ERRCODE='55000'; END IF;
    RETURN NEW;
  END IF;
  IF NEW.sourcing_contract_document_id IS DISTINCT FROM (
    SELECT sourcing_contract_document_id FROM sourcing_contract_documents
    WHERE sourcing_case_id=NEW.sourcing_case_id ORDER BY contract_version DESC LIMIT 1
  ) THEN RAISE EXCEPTION 'operation requires latest contract revision' USING ERRCODE='55000'; END IF;
  RETURN NEW;
END; $$;

CREATE OR REPLACE FUNCTION sourcing_schedule_original_content(document_id uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$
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
      || CASE WHEN jsonb_typeof(line.value->'lineId')='string'
          THEN jsonb_build_object('lineId',line.value->>'lineId','deliveryDate',line.value->>'deliveryDate') ELSE '{}'::jsonb END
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

CREATE OR REPLACE FUNCTION guard_sourcing_schedule_record() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE event operation_events%ROWTYPE; expected jsonb; proposed jsonb; allowed_lines jsonb; expected_send date; expected_delivery date;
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
  proposed:=expected || jsonb_build_object('contractNumber',NEW.reserved_number)
    || CASE WHEN NEW.send_on IS NOT NULL THEN jsonb_build_object('estimatedCutPieceSendDate',NEW.send_on::text) ELSE '{}'::jsonb END
    || CASE WHEN NEW.deliver_on IS NOT NULL THEN jsonb_build_object('deliveryDate',NEW.deliver_on::text) ELSE '{}'::jsonb END;
  -- Only the factory promises of PO lines already on this document may change.
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(expected->'lines') l WHERE l ? 'lineId') THEN
    SELECT jsonb_agg(l.value || jsonb_build_object('deliveryDate',coalesce(edit.value->>'date',l.value->>'deliveryDate')) ORDER BY l.n)
    INTO allowed_lines FROM jsonb_array_elements(expected->'lines') WITH ORDINALITY l(value,n)
      JOIN digital_production_child_lines child ON child.module='sourcing' AND child.child_id=NEW.sourcing_case_id
        AND child.line_id=(l.value->>'lineId')::uuid AND child.child_line_key=l.value->>'position'
      JOIN digital_production_po_lines po USING(production_order_id,line_id)
      LEFT JOIN LATERAL jsonb_array_elements(event.after_state->'poDates') edit ON edit.value->>'lineId'=l.value->>'lineId'
    WHERE po.factory_delivery_date::text=l.value->>'deliveryDate'
      AND (edit.value IS NULL OR po.factory_date_version=(edit.value->>'expectedVersion')::int)
      AND coalesce(edit.value->>'date',l.value->>'deliveryDate')::date >= expected_send
      AND (po.customer_date_version=0 OR po.customer_delivery_date IS NULL
        OR coalesce(edit.value->>'date',l.value->>'deliveryDate')::date<=po.customer_delivery_date);
    IF jsonb_array_length(allowed_lines) IS DISTINCT FROM jsonb_array_length(expected->'lines')
      OR expected_delivery IS DISTINCT FROM (SELECT min((x->>'deliveryDate')::date) FROM jsonb_array_elements(allowed_lines) x)
    THEN RAISE EXCEPTION 'invalid schedule PO basis' USING ERRCODE='23514'; END IF;
    proposed:=proposed || jsonb_build_object('lines',allowed_lines);
  END IF;
  IF NEW.status<>'generating' OR event.event_id IS NULL OR event.action<>'sourcing.contract.schedule.request'
    OR event.entity_type<>'sourcing_case' OR event.entity_id<>NEW.sourcing_case_id::text OR event.actor_id<>NEW.requested_by
    OR NOT event.actor_roles @> ARRAY['production_management']::text[] OR event.authorization_capability<>'sourcing:decision:record'
    OR event.reason IS DISTINCT FROM NEW.reason OR event.before_state->>'documentId' IS DISTINCT FROM NEW.base_document_id::text
    OR event.after_state->>'scheduleId' IS DISTINCT FROM NEW.schedule_change_id::text
    OR NOT sourcing_schedule_actor_can_write(NEW.requested_by)
    OR NOT sourcing_schedule_basis_current(NEW.sourcing_case_id,NEW.base_document_id,NEW.base_fingerprint)
    OR expected IS NULL OR NEW.old_content IS DISTINCT FROM expected OR expected_send>expected_delivery
    OR (proposed-'contractNumber') IS NOT DISTINCT FROM (expected-'contractNumber')
    OR NEW.content IS DISTINCT FROM proposed
  THEN RAISE EXCEPTION 'schedule dates require authorized unchanged current contract content' USING ERRCODE='42501'; END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION digital_merchandiser_todo_transfer(old_row rework_todos,new_row rework_todos)
RETURNS boolean LANGUAGE plpgsql STABLE AS $$
DECLARE event operation_events%ROWTYPE; assignment audit_events%ROWTYPE; mother digital_production_orders%ROWTYPE;
BEGIN
  IF old_row.status NOT IN ('pending','blocked_recipient') OR new_row.status<>'pending'
     OR old_row.recipient_user_id=new_row.recipient_user_id OR old_row.todo_type<>'business_action'
     OR old_row.entity_type<>'sourcing_case' OR old_row.required_role<>'order_merchandiser'
     OR old_row.route_descriptor->>'routeName'<>'sourcing_detail'
     OR old_row.route_descriptor->>'entityId' IS DISTINCT FROM old_row.entity_id
     OR NOT ((old_row.category IN ('sourcing_contract_return','sourcing_transfer_contract_return','sourcing_price_contract_return','sourcing_schedule_contract_return') AND old_row.required_capability='sourcing:contract:record')
         OR (old_row.category='sourcing_merchandiser_correction' AND old_row.required_capability='sourcing:inquiry:create'))
     OR NOT (old_row.dedupe_key ~ ('^sourcing:'||old_row.entity_id||':(return|correction):[0-9]+$')
       OR old_row.dedupe_key ~ ('^sourcing:'||old_row.entity_id||':(transfer-return|price-return|schedule-return):[0-9a-f-]{36}:[0-9a-f-]{36}$'))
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

CREATE OR REPLACE FUNCTION sourcing_contract_return_business_state(target uuid)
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
 IF EXISTS(SELECT 1 FROM sourcing_contract_schedule_changes ch WHERE ch.reserved_document_id=return_cycle_id AND ch.status='published') THEN
  SELECT f.business_ready_at,f.business_time INTO ready FROM sourcing_contract_business_ready_facts f
    WHERE f.sourcing_contract_document_id=return_cycle_id AND f.sourcing_case_id=target;
 ELSIF return_cycle_id IS NOT NULL THEN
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
 WHERE s.sourcing_case_id=target AND (return_cycle_id IS NULL OR d.sourcing_approval_snapshot_id=return_cycle_id
   OR EXISTS(SELECT 1 FROM sourcing_schedule_return_basis(d.sourcing_contract_document_id) basis
     WHERE basis.reserved_document_id=return_cycle_id) AND d.sourcing_contract_document_id=(
     SELECT doc.sourcing_contract_document_id FROM sourcing_contract_documents doc
     WHERE doc.sourcing_case_id=target ORDER BY doc.contract_version DESC LIMIT 1))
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
