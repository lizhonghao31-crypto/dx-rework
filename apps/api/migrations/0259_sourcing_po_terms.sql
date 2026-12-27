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
    IF transferring AND lines IS NOT NULL AND NOT EXISTS(
      SELECT FROM jsonb_array_elements(lines) l WHERE (l->>'position')::integer=row_data.position
    ) THEN CONTINUE; END IF;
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
    OR NEW.proposed_quantity IS DISTINCT FROM (SELECT sum(pieces) FROM sourcing_changed_rates(NEW.from_decision_id,NEW.operation_event_id,NEW.proposed_unit_price,true))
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
  IF source_case.sourcing_case_id IS NULL OR NEW.quantity IS DISTINCT FROM (CASE WHEN NEW.source_type='factory_change' THEN (SELECT sum(pieces) FROM sourcing_changed_rates(NEW.supersedes_decision_id,
            (SELECT operation_event_id FROM sourcing_factory_change_requests WHERE factory_change_request_id=NEW.source_change_request_id),NEW.unit_price,true)) ELSE source_case.order_quantity END) THEN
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
          (SELECT sum(pieces) FROM sourcing_changed_rates(NEW.supersedes_decision_id,
            (SELECT operation_event_id FROM sourcing_factory_change_requests WHERE factory_change_request_id=NEW.source_change_request_id),NEW.unit_price,true)),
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

CREATE OR REPLACE FUNCTION guard_sourcing_factory_transfer_line() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE transfer sourcing_production_factory_transfers%ROWTYPE; expected record;
BEGIN
 SELECT * INTO transfer FROM sourcing_production_factory_transfers WHERE factory_decision_id=NEW.factory_decision_id;
 PERFORM 1 FROM sourcing_production_orders WHERE production_order_id=transfer.production_order_id FOR UPDATE;
 SELECT line.* INTO expected FROM sourcing_production_orders production
 CROSS JOIN LATERAL sourcing_factory_remaining_lines(production.sourcing_case_id,transfer.from_decision_id) line
 WHERE production.production_order_id=transfer.production_order_id AND line.position=NEW.position;
 IF expected.position IS NULL OR NEW.retained_quantity<expected.completed_quantity
 OR NEW.transferred_quantity IS DISTINCT FROM coalesce((SELECT quantity FROM sourcing_decision_lines
   WHERE sourcing_decision_id=NEW.factory_decision_id AND position=NEW.position),0)
 OR NEW.transferred_quantity NOT IN (0,expected.quantity)
 OR NEW.retained_quantity+NEW.transferred_quantity IS DISTINCT FROM expected.planned_quantity
 OR NOT (NEW.transferred_quantity=0 OR EXISTS(SELECT 1 FROM sourcing_decision_lines line
   WHERE sourcing_decision_id=NEW.factory_decision_id AND position=NEW.position AND quantity=NEW.transferred_quantity))
 THEN RAISE EXCEPTION 'factory allocation must preserve completed quantities by stable source position' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION sourcing_factory_remaining_lines(case_id uuid,decision_id uuid)
RETURNS TABLE("position" integer,planned_quantity integer,completed_quantity integer,quantity integer) LANGUAGE sql STABLE AS $$
 SELECT line.position,line.quantity,retained.units,GREATEST(line.quantity-retained.units,0)::integer
 FROM sourcing_production_orders production
 CROSS JOIN LATERAL (SELECT sourcing_factory_execution_basis(case_id,decision_id) AS id) basis
 CROSS JOIN LATERAL sourcing_factory_execution_lines(production.production_order_id,basis.id) line
 CROSS JOIN LATERAL (
   SELECT GREATEST(line.completed_quantity,
     LEAST(line.quantity,COALESCE(sum(COALESCE(correction.actual_quantity,receipt.actual_quantity)),0)))::integer AS units
   FROM sourcing_production_receipt_links original
   JOIN receiving_receipts receipt USING(receipt_id)
   JOIN receiving_batches batch ON batch.receiving_batch_id=receipt.receiving_batch_id AND batch.deleted_at IS NULL
   JOIN cutting_orders cut ON cut.cutting_order_id=receipt.cutting_order_id
     AND cut.sourcing_case_id=case_id AND cut.sourcing_line_position=line.position
   LEFT JOIN LATERAL (
     SELECT actual_quantity FROM receiving_receipt_corrections
     WHERE receipt_id=receipt.receipt_id ORDER BY created_at DESC,correction_id DESC LIMIT 1
   ) correction ON true
   WHERE original.production_order_id=production.production_order_id
     AND COALESCE(original.factory_decision_id,production.sourcing_decision_id)=basis.id
     AND EXISTS (
       SELECT 1 FROM digital_production_child_lines actual
       JOIN digital_production_child_lines cutting USING(production_order_id,line_id)
       JOIN digital_production_child_links execution USING(production_order_id)
       WHERE actual.module='receiving' AND actual.child_id=receipt.receipt_id
         AND cutting.module='cutting' AND cutting.child_id=cut.cutting_order_id
         AND execution.module='production' AND execution.child_id=production.production_order_id
     )
 ) retained
 WHERE production.sourcing_case_id=case_id
 UNION ALL
 SELECT line.position,line.quantity,0,line.quantity FROM sourcing_decision_lines line
 WHERE line.sourcing_case_id=case_id AND line.sourcing_decision_id=decision_id AND NOT EXISTS(SELECT 1 FROM sourcing_production_orders WHERE sourcing_case_id=case_id);
$$;

CREATE OR REPLACE VIEW sourcing_production_factory_orders AS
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
  'processes',approval.processes,'delivery_date',sourcing_factory_delivery_date(decision.sourcing_decision_id,approval.delivery_date)
 )) projected;

CREATE OR REPLACE FUNCTION sourcing_execution_settlements(case_id uuid)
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

 UNION ALL
 -- The same price lineage can have several approval IDs. Map it to the
 -- actual starting snapshot selected by initialFactoryPlan, then retain one
 -- execution per transfer. Keep the commercial approval separate.
 SELECT coalesce(anchor.sourcing_decision_id,assignment.basis),
   a.sourcing_decision_id,a.decision_version,a.supplier_id,a.supplier_code_snapshot,
   a.supplier_name_snapshot,sum(line.quantity)::int,price.unit_price,sum(line.total_amount),
   d.sourcing_contract_document_id,d.contract_version,d.snapshot_fingerprint,
   sourcing_contract_display_number(d.sourcing_contract_document_id,d.contract_number),d.pdf_attachment_id,d.status,
   jsonb_agg(jsonb_build_object('position',line.position,'styleNo',line.style_no,'color',line.color,
       'quantity',line.quantity,'unitPrice',line.unit_price::text,'totalAmount',line.total_amount::text) ORDER BY line.position),
   a.sourcing_decision_id=last_approval.sourcing_decision_id
 FROM sourcing_case_facts_at(case_id) base
 JOIN LATERAL (SELECT * FROM sourcing_approval_snapshots WHERE sourcing_case_id=case_id ORDER BY decision_version DESC LIMIT 1) last_approval
   ON last_approval.quantity<base.order_quantity
 JOIN sourcing_approval_snapshots a ON a.sourcing_case_id=case_id
 CROSS JOIN LATERAL (SELECT sourcing_factory_execution_basis(case_id,a.sourcing_decision_id) AS basis) assignment
 LEFT JOIN LATERAL (
   SELECT full_order.sourcing_decision_id
   FROM sourcing_approval_snapshots full_order
   WHERE full_order.sourcing_case_id=case_id AND full_order.quantity=base.order_quantity
   ORDER BY full_order.decision_version DESC LIMIT 1
 ) anchor ON sourcing_factory_execution_basis(case_id,anchor.sourcing_decision_id)=assignment.basis
 JOIN sourcing_approval_snapshot_lines line ON line.sourcing_approval_snapshot_id=a.sourcing_approval_snapshot_id
 JOIN sourcing_decisions price ON price.sourcing_decision_id=a.sourcing_decision_id
 LEFT JOIN LATERAL (SELECT * FROM sourcing_contract_documents WHERE sourcing_approval_snapshot_id=a.sourcing_approval_snapshot_id
                    ORDER BY contract_version DESC LIMIT 1) d ON true
 WHERE NOT EXISTS (SELECT 1 FROM sourcing_production_orders WHERE sourcing_case_id=case_id)
   AND NOT EXISTS (SELECT 1 FROM sourcing_approval_snapshots later JOIN sourcing_approval_snapshot_lines other USING(sourcing_approval_snapshot_id)
                   WHERE later.sourcing_case_id=case_id AND later.decision_version>a.decision_version AND other.position=line.position)
   AND EXISTS(SELECT 1 FROM sourcing_cases c WHERE c.sourcing_case_id=case_id AND c.deleted_at IS NULL)
 GROUP BY a.sourcing_approval_snapshot_id,anchor.sourcing_decision_id,assignment.basis,price.unit_price,d.sourcing_contract_document_id,
          d.contract_version,d.snapshot_fingerprint,d.contract_number,d.pdf_attachment_id,d.status,last_approval.sourcing_decision_id
 ORDER BY 3
$$;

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
      AND snapshot.sourcing_decision_id=(SELECT a.sourcing_decision_id FROM sourcing_approval_snapshots a
        WHERE a.sourcing_case_id=NEW.sourcing_case_id AND a.quantity=(SELECT order_quantity FROM sourcing_case_facts_at(NEW.sourcing_case_id))
        ORDER BY a.decision_version DESC LIMIT 1)
      AND document.contract_version=(SELECT max(contract_version) FROM sourcing_contract_documents
        WHERE sourcing_approval_snapshot_id=NEW.sourcing_approval_snapshot_id)
      AND EXISTS(SELECT 1 FROM sourcing_contract_documents live JOIN sourcing_decisions final ON final.sourcing_decision_id=live.sourcing_decision_id
        WHERE final.sourcing_case_id=NEW.sourcing_case_id AND live.status='ready' AND live.pdf_attachment_id IS NOT NULL
          AND final.decision_version=(SELECT max(decision_version) FROM sourcing_decisions WHERE sourcing_case_id=NEW.sourcing_case_id)
          AND live.contract_version=(SELECT max(contract_version) FROM sourcing_contract_documents WHERE sourcing_case_id=NEW.sourcing_case_id)
          AND live.sourcing_contract_document_id::text=event.after_state->>'contractDocumentId'
          AND (live.sourcing_decision_id=NEW.sourcing_decision_id OR EXISTS(SELECT 1 FROM sourcing_execution_settlements(NEW.sourcing_case_id)
               WHERE execution_id=NEW.sourcing_decision_id AND NOT current_factory)))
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
            AND (f.payload->>'supplierId'=NEW.supplier_id::text OR EXISTS(
              SELECT 1 FROM sourcing_execution_settlements(NEW.sourcing_case_id) assigned
              WHERE assigned.supplier_id::text=f.payload->>'supplierId' AND assigned.document_id::text=f.payload#>>'{dispatchEvidence,contractDocumentId}'
            ))
        )) ELSE (event.actor_roles @> ARRAY['root_superuser']::text[] OR
        (event.actor_roles @> ARRAY['order_merchandiser']::text[] AND event.actor_id=source_case.created_by)) END)
      AND coalesce(event.after_state->>'baseContractId',event.after_state->>'contractDocumentId')=NEW.sourcing_contract_document_id::text
  ) THEN RAISE EXCEPTION 'dispatch requires current approved ready contract and authorized audit' USING ERRCODE='55000'; END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION guard_sourcing_current_contract() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM sourcing_cases WHERE sourcing_case_id=NEW.sourcing_case_id FOR UPDATE;
  -- The retained factory still has an effective contract of its own.
  -- The dispatch audit must name both this exact allocation and the newest approved contract.
  IF TG_TABLE_NAME='sourcing_production_orders' THEN
    IF EXISTS(SELECT 1 FROM sourcing_execution_settlements(NEW.sourcing_case_id) old_factory
      JOIN operation_events evt ON evt.event_id=NEW.operation_event_id
      WHERE NOT old_factory.current_factory AND old_factory.document_id=NEW.sourcing_contract_document_id
        AND old_factory.execution_id=NEW.sourcing_decision_id AND old_factory.status='ready'
        AND evt.after_state->>'baseContractId'=old_factory.document_id::text
        AND evt.after_state->>'contractDocumentId'=(SELECT sourcing_contract_document_id::text
          FROM sourcing_contract_documents WHERE sourcing_case_id=NEW.sourcing_case_id ORDER BY contract_version DESC LIMIT 1))
    THEN RETURN NEW; END IF;
  END IF;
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

CREATE OR REPLACE FUNCTION guard_sourcing_production_receipt_link()
RETURNS trigger LANGUAGE plpgsql AS $production_receipt$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM receiving_receipts receipt
    JOIN sourcing_production_factory_orders production
      ON production.production_order_id=NEW.production_order_id AND production.factory_decision_id IS NOT DISTINCT FROM NEW.factory_decision_id
    JOIN operation_events event
      ON event.event_id=NEW.operation_event_id
    WHERE receipt.receipt_id=NEW.receipt_id
      AND receipt.operation_event_id=NEW.operation_event_id
      AND (
        -- Keep the historical shipment path for orders without a digital dispatch.
        EXISTS (
          SELECT 1 FROM sourcing_production_shipments shipment
          WHERE shipment.production_order_id=NEW.production_order_id
            AND shipment.factory_decision_id IS NOT DISTINCT FROM NEW.factory_decision_id
            AND (receipt.received_at AT TIME ZONE 'Asia/Shanghai')::date>=shipment.shipped_on
        )
        OR (
          receipt.cutting_order_id IS NOT NULL
          AND event.after_state->>'productionOrderId'=NEW.production_order_id::text
          AND EXISTS (
            SELECT 1 FROM digital_production_child_links link
            JOIN digital_factory_routes route USING(production_order_id)
            JOIN digital_factory_facts f USING(preparation_id)
            CROSS JOIN LATERAL jsonb_array_elements(f.payload#>'{dispatchEvidence,cuts}') lot
            JOIN sourcing_approval_snapshots approved
              ON approved.sourcing_approval_snapshot_id::text=coalesce(lot#>>'{factory,approvalId}',f.payload#>>'{dispatchEvidence,approvalSnapshotId}')
             AND approved.sourcing_case_id::text=f.payload#>>'{dispatchEvidence,sourcingCaseId}'
             AND approved.sourcing_decision_id::text=coalesce(lot#>>'{factory,decisionId}',f.payload#>>'{dispatchEvidence,sourcingDecisionId}')
             AND approved.supplier_id::text=coalesce(lot#>>'{factory,supplierId}',f.payload->>'supplierId')
            JOIN cutting_orders cut ON cut.cutting_order_id::text=lot->>'cuttingOrderId'
            JOIN digital_production_child_lines allocation
              ON allocation.module='production' AND allocation.child_id=NEW.production_order_id
             AND allocation.production_order_id=link.production_order_id
             AND allocation.line_id::text=lot->>'lineId' AND allocation.child_line_key=cut.sourcing_line_position::text
            WHERE link.module='production' AND link.child_id=NEW.production_order_id
              AND approved.sourcing_case_id=production.sourcing_case_id AND approved.supplier_id=production.supplier_id
              AND production.sourcing_decision_id=sourcing_factory_execution_basis(approved.sourcing_case_id,approved.sourcing_decision_id)
              AND (NOT (lot ? 'factory') OR EXISTS(
                SELECT 1 FROM sourcing_approval_snapshot_lines line JOIN sourcing_contract_documents doc USING(sourcing_approval_snapshot_id)
                WHERE line.sourcing_approval_snapshot_id=approved.sourcing_approval_snapshot_id AND line.position=cut.sourcing_line_position
                  AND doc.sourcing_contract_document_id::text=lot#>>'{factory,contractId}' AND doc.status='ready'))
              AND cut.cutting_order_id=receipt.cutting_order_id AND (lot->>'quantity')::int>0
              AND f.kind='仓库实际发厂' AND f.occurred_at<=receipt.received_at
          )
        )
      )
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
    RAISE EXCEPTION 'receipt link must match dispatched production source and actual receipt audit'
      USING ERRCODE='55000';
  END IF;
  RETURN NEW;
END;
$production_receipt$;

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
          AND CASE WHEN EXISTS(
            SELECT 1 FROM sourcing_production_orders p JOIN operation_events actual ON actual.event_id=p.operation_event_id
            WHERE p.production_order_id=NEW.production_order_id AND p.xmin::text=(txid_current()%4294967296)::text
              AND actual.action='sourcing.production.dispatch' AND actual.after_state->>'baseContractId'=p.sourcing_contract_document_id::text
          ) THEN (production.dispatched_at AT TIME ZONE 'Asia/Shanghai')::date
          ELSE sourcing_production_business_date(NEW.production_order_id,NEW.operation_event_id) END=NEW.business_date)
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
