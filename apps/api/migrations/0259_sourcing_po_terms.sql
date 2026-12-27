-- Immutable proposal lines live on the original operation event. There is no
-- parallel quotation, no rewrite of approved rows and no new workflow state.
-- Older in-flight requests contain a single rate. Preserve their recorded
-- approval routing and apply that rate only to the actual eligible quantities.
CREATE FUNCTION sourcing_changed_rates(base_id uuid, event_ref uuid, uniform_rate numeric, transferring boolean)
RETURNS TABLE (pos int, pieces int, previous_rate numeric, rate numeric)
LANGUAGE plpgsql STABLE AS $$
DECLARE lines jsonb; base_case uuid; row_data record; proposed jsonb; n int:=0;
BEGIN
  SELECT after_state->'terms'->'lines' INTO lines FROM operation_events WHERE event_id=event_ref;
  SELECT sourcing_case_id INTO base_case FROM sourcing_decisions WHERE sourcing_decision_id=base_id;
  FOR row_data IN
    SELECT l.position,l.unit_price,CASE WHEN transferring THEN r.quantity ELSE l.quantity END AS quantity
    FROM sourcing_decision_lines l LEFT JOIN (
      SELECT * FROM sourcing_factory_remaining_lines(base_case,base_id) WHERE transferring
    ) r ON l.position=r.position
    WHERE l.sourcing_decision_id=base_id ORDER BY l.position
  LOOP
    IF row_data.quantity IS NULL OR row_data.quantity<=0 THEN CONTINUE; END IF;
    pos:=row_data.position; pieces:=row_data.quantity; previous_rate:=row_data.unit_price;
    rate:=uniform_rate;
    IF lines IS NOT NULL THEN
      SELECT x INTO proposed FROM jsonb_array_elements(lines) x WHERE (x->>'position')::int=pos;
      rate:=(proposed->>'unitPrice')::numeric;
      IF rate IS NULL OR rate<=0 OR rate<>round(rate,4) OR n=0 AND rate<>uniform_rate AND NOT transferring
        OR (proposed->>'previousUnitPrice')::numeric IS DISTINCT FROM previous_rate
        OR COALESCE((proposed->>'quantity')::int,0)<pieces
        OR NOT transferring AND (proposed->>'quantity')::int<>pieces THEN
        RAISE EXCEPTION 'PO rate or quantity does not match its decision' USING ERRCODE='23514';
      END IF;
    END IF;
    n:=n+1;
    RETURN NEXT;
  END LOOP;
  IF n=0 OR lines IS NOT NULL AND NOT transferring AND n<>jsonb_array_length(lines) THEN
    RAISE EXCEPTION 'PO scope changed' USING ERRCODE='23514';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION guard_sourcing_price_request() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE basis sourcing_decisions%ROWTYPE; event operation_events%ROWTYPE;
BEGIN
  PERFORM sourcing_assert_price_basis(NEW.sourcing_case_id,NEW.base_decision_id,NEW.base_document_id);
  IF EXISTS(SELECT 1 FROM sourcing_price_reapplications request WHERE request.sourcing_case_id=NEW.sourcing_case_id
    AND NOT EXISTS(SELECT 1 FROM sourcing_price_reviews review WHERE review.price_request_id=request.price_request_id)) THEN
    RAISE EXCEPTION 'an unresolved price request must be reviewed or cancelled first' USING ERRCODE='55000';
  END IF;
  SELECT * INTO basis FROM sourcing_decisions WHERE sourcing_decision_id=NEW.base_decision_id;
  SELECT * INTO event FROM operation_events WHERE event_id=NEW.operation_event_id;
  IF NEW.requires_owner_approval IS DISTINCT FROM
       (SELECT bool_or(rate>previous_rate) FROM sourcing_changed_rates(NEW.base_decision_id,NEW.operation_event_id,NEW.unit_price,false))
    OR (NOT EXISTS(SELECT 1 FROM sourcing_changed_rates(NEW.base_decision_id,NEW.operation_event_id,NEW.unit_price,false) WHERE rate<>previous_rate)
        AND NOT coalesce(event.after_state->'terms' ? 'processes',false))
    OR event.event_id IS NULL OR event.action<>'sourcing.price_reapplication.request' OR event.entity_id<>NEW.sourcing_case_id::text
    OR event.actor_id<>NEW.requested_by OR event.request_id<>NEW.request_id OR event.reason IS DISTINCT FROM NEW.reason
    OR event.authorization_capability<>'sourcing:decision:record'
    OR NOT (event.actor_roles @> ARRAY['root_superuser']::text[] OR event.actor_roles @> ARRAY['production_management']::text[])
    OR event.after_state->>'priceRequestId' IS DISTINCT FROM NEW.price_request_id::text
    OR (event.after_state->>'unitPrice')::numeric IS DISTINCT FROM NEW.unit_price
    OR event.before_state->>'decisionId' IS DISTINCT FROM NEW.base_decision_id::text
    OR event.before_state->>'documentId' IS DISTINCT FROM NEW.base_document_id::text THEN
    RAISE EXCEPTION 'price request requires unchanged approved basis and production-management audit' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION sourcing_validate_price_effect(proposed sourcing_decisions) RETURNS void LANGUAGE plpgsql AS $$
DECLARE request sourcing_price_reapplications%ROWTYPE; basis sourcing_decisions%ROWTYPE;
BEGIN
  SELECT * INTO request FROM sourcing_price_reapplications WHERE price_request_id=proposed.source_price_request_id;
  PERFORM sourcing_assert_price_basis(proposed.sourcing_case_id,request.base_decision_id,request.base_document_id);
  SELECT * INTO basis FROM sourcing_decisions WHERE sourcing_decision_id=request.base_decision_id;
  IF request.sourcing_case_id IS DISTINCT FROM proposed.sourcing_case_id
    OR proposed.supersedes_decision_id IS DISTINCT FROM basis.sourcing_decision_id OR proposed.decision_version<>basis.decision_version+1
    OR proposed.unit_price<>request.unit_price
    OR (proposed.supplier_id,proposed.supplier_code_snapshot,proposed.supplier_name_snapshot,proposed.quantity,proposed.crafts,proposed.cutting_process,proposed.cutting_process_other)
      IS DISTINCT FROM (basis.supplier_id,basis.supplier_code_snapshot,basis.supplier_name_snapshot,basis.quantity,basis.crafts,basis.cutting_process,basis.cutting_process_other)
    OR proposed.total_amount IS DISTINCT FROM (SELECT sum(round(pieces*rate,2)) FROM sourcing_changed_rates(request.base_decision_id,request.operation_event_id,request.unit_price,false))
    OR NOT EXISTS(SELECT 1 FROM sourcing_price_reviews review JOIN operation_events event ON event.event_id=review.operation_event_id
      WHERE review.price_request_id=request.price_request_id AND review.decision='approved' AND review.operation_event_id=proposed.operation_event_id
        AND event.actor_id=proposed.decided_by AND event.request_id=proposed.request_id AND event.reason IS NOT DISTINCT FROM proposed.decision_reason) THEN
    RAISE EXCEPTION 'price effect must match its approved immutable request without changing non-price facts' USING ERRCODE='55000';
  END IF;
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
      COALESCE(sourcing_price_contract_field(document_id,'partyBRepresentative'),basis.party_b_representative),COALESCE(sourcing_price_contract_field(document_id,'payeeName'),basis.payee_name),COALESCE(sourcing_price_contract_field(document_id,'bankAccount'),basis.bank_account),COALESCE(sourcing_price_contract_field(document_id,'bankName'),basis.bank_name),basis.quantity,basis.daxing_unit_price,sourcing_effective_send_date(NEW.sourcing_case_id,basis.estimated_cut_piece_send_date),coalesce((SELECT ARRAY(SELECT jsonb_array_elements_text(e.after_state->'terms'->'processes'))
        FROM sourcing_price_reapplications r JOIN operation_events e ON e.event_id=r.operation_event_id
        WHERE r.price_request_id=decision.source_price_request_id AND e.after_state->'terms' ? 'processes'),basis.processes),basis.gender,basis.style_name_snapshot)
    OR NEW.delivery_date IS DISTINCT FROM sourcing_effective_delivery_date(NEW.sourcing_case_id,basis.delivery_date)
    OR NEW.total_amount<>decision.total_amount OR NEW.decision_version<>decision.decision_version
    OR NEW.operation_event_id<>decision.operation_event_id OR NEW.approved_by<>decision.decided_by OR NEW.request_id<>decision.request_id THEN
    RAISE EXCEPTION 'price approval must preserve the approved non-price contract basis' USING ERRCODE='55000';
  END IF;
  RETURN NEW;
END $$;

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
    OR NEW.proposed_total_amount IS DISTINCT FROM (SELECT sum(round(rate*pieces,2)) FROM sourcing_changed_rates(NEW.from_decision_id,NEW.operation_event_id,NEW.proposed_unit_price,true))
    OR NEW.requires_owner_approval IS DISTINCT FROM
       (SELECT bool_or(rate>previous_rate) FROM sourcing_changed_rates(NEW.from_decision_id,NEW.operation_event_id,NEW.proposed_unit_price,true))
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
          (SELECT sum(round(rate*pieces,2)) FROM sourcing_changed_rates(NEW.supersedes_decision_id,source_change.operation_event_id,NEW.unit_price,true))) THEN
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

-- Validate the actual line writes too. A matching total cannot legitimize
-- swapping rates between two equally sized POs.
CREATE FUNCTION guard_sourcing_changed_rate_line() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE approved jsonb;
BEGIN
  SELECT e.after_state->'terms'->'lines' INTO approved
  FROM sourcing_decisions d
  LEFT JOIN sourcing_price_reapplications p ON p.price_request_id=d.source_price_request_id
  LEFT JOIN sourcing_factory_change_requests f ON f.factory_change_request_id=d.source_change_request_id
  JOIN operation_events e ON e.event_id=coalesce(p.operation_event_id,f.operation_event_id)
  WHERE d.sourcing_decision_id=NEW.sourcing_decision_id;
  IF approved IS NOT NULL AND NOT EXISTS(
    SELECT 1 FROM jsonb_array_elements(approved) l
    WHERE (l->>'position')::int=NEW.position AND (l->>'unitPrice')::numeric=NEW.unit_price
      AND (l->>'quantity')::int>=NEW.quantity
  ) THEN RAISE EXCEPTION 'line must match its approved PO' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER sourcing_changed_rate_line_guard BEFORE INSERT ON sourcing_decision_lines
 FOR EACH ROW EXECUTE FUNCTION guard_sourcing_changed_rate_line();

CREATE OR REPLACE FUNCTION set_sourcing_factory_change_price_policy()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  SELECT bool_or(rate>previous_rate) INTO NEW.requires_owner_approval
    FROM sourcing_changed_rates(NEW.from_decision_id,NEW.operation_event_id,NEW.proposed_unit_price,true);
  RETURN NEW;
END $$;
