-- Preserve the exact original documents. Historical use does not grant a finance decision.
-- The old tables remain intact until the separate, reconciled removal.
CREATE TABLE digital_cost_history (
 production_order_id uuid NOT NULL REFERENCES digital_production_orders(production_order_id),
 version integer NOT NULL,
 document jsonb NOT NULL,
 original jsonb NOT NULL,
 published_at timestamptz,
 PRIMARY KEY(production_order_id,version)
);
INSERT INTO digital_cost_history
 SELECT v.production_order_id,v.version,v.document,to_jsonb(v),v.published_at FROM digital_budget_versions v
 UNION ALL
 SELECT d.production_order_id,d.version,d.document,to_jsonb(d),NULL FROM digital_budget_documents d WHERE d.status='draft';
CREATE TRIGGER cost_history_immutable BEFORE UPDATE OR DELETE ON digital_cost_history
 FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

CREATE TABLE digital_cost_image_copies (
 production_order_id uuid NOT NULL REFERENCES digital_production_orders(production_order_id),
 review_id uuid NOT NULL REFERENCES digital_cost_reviews(review_id),
 source_attachment_id uuid NOT NULL REFERENCES attachments(attachment_id),
 actor_id uuid NOT NULL REFERENCES app_users(id),
 attachment_id uuid NOT NULL UNIQUE REFERENCES attachments(attachment_id) ON DELETE CASCADE,
 PRIMARY KEY(production_order_id,review_id,source_attachment_id,actor_id)
);

-- Reference the actual finance decision, including when it preceded the order.
-- Old IE events are immutable. Their numeric reference still denotes their original document.
ALTER TABLE sourcing_ie_quotes DROP CONSTRAINT sourcing_ie_quote_adopted_budget_fk,
 ADD COLUMN adopted_finishing numeric(16,2) CHECK(adopted_finishing IS NULL OR (adopted_finishing>0 AND adopted_cost_review_id IS NOT NULL)),
 ADD COLUMN adopted_cost_review_id uuid REFERENCES digital_cost_decisions(review_id),
 ADD CONSTRAINT sourcing_ie_cost_pair CHECK (
  (adopted_budget_order_id IS NULL)=(adopted_budget_version IS NULL)
  AND (adopted_cost_review_id IS NULL OR adopted_budget_order_id IS NOT NULL));
ALTER TABLE sourcing_decisions ADD COLUMN includes_finishing boolean;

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
           AND (earlier.adopted_cost_review_id IS NULL OR earlier.adopted_budget_version<NEW.adopted_budget_version))
       AND NOT EXISTS(SELECT 1 FROM sourcing_approval_snapshots approval WHERE approval.sourcing_case_id=NEW.sourcing_case_id)
    ) OR NOT EXISTS(
      SELECT 1
      FROM digital_production_child_links link
      JOIN digital_production_orders mother ON mother.production_order_id=link.production_order_id
      JOIN digital_cost_reviews review ON review.source_id=mother.source_id AND review.review_id=NEW.adopted_cost_review_id
      JOIN digital_cost_decisions decision ON decision.review_id=review.review_id AND decision.returned_row IS NULL
      JOIN digital_quotation_documents quotation ON quotation.quote_id=review.quote_id AND quotation.production_order_id=mother.production_order_id
      JOIN digital_quotation_versions version ON version.quote_id=review.quote_id AND version.version=review.confirmation_version
      CROSS JOIN LATERAL jsonb_array_elements(review.snapshot->'rows') AS part(row)
      CROSS JOIN LATERAL (SELECT quotation.price_sources->(NEW.adopted_quotation_row_id::text) AS field) AS price
      WHERE link.module='sourcing' AND link.child_id=NEW.sourcing_case_id AND link.production_order_id=NEW.adopted_budget_order_id
        AND review.revision=NEW.adopted_budget_version AND quotation.source_id=mother.source_id AND version.customer_code=mother.customer_code
        AND NOT EXISTS(SELECT 1 FROM digital_cost_reviews newer WHERE newer.quote_id=review.quote_id AND newer.revision>review.revision)
        AND quotation.confirmed_version=version.version AND quotation.version=(review.snapshot->>'version')::int
        AND quotation.assembly->'rows'->(NEW.adopted_quotation_row_id::text)->>'kind'='ie'
        AND quotation.assembly->'rows'->(NEW.adopted_quotation_row_id::text)->>'sourceRef'='ie:processing'
        AND part.row->>'rowId'=NEW.adopted_quotation_row_id::text AND part.row->>'unit'='件'
        AND part.row->>'consumption'='1' AND (part.row->>'unitPrice')::numeric=NEW.unit_price
        AND price.field->>'actorId'=NEW.quoted_by::text AND (price.field->>'recordedAt')::timestamptz=NEW.quoted_at
        AND (price.field->>'finishingUnitPrice')::numeric IS NOT DISTINCT FROM NEW.adopted_finishing
        AND price.field->>'role' IN ('ie_reviewer','root_superuser')
    ) THEN
      RAISE EXCEPTION 'sourcing IE adoption requires its approved cost review and original processing price' USING ERRCODE='23514';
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
          LEFT JOIN digital_cost_reviews review ON review.review_id=quote.adopted_cost_review_id
          LEFT JOIN digital_cost_decisions decision ON decision.review_id=review.review_id
          LEFT JOIN digital_quotation_documents quotation ON quotation.quote_id=review.quote_id
          WHERE quote.sourcing_case_id=NEW.sourcing_case_id AND quote.quote_version=(
              SELECT max(latest.quote_version) FROM sourcing_ie_quotes latest WHERE latest.sourcing_case_id=NEW.sourcing_case_id)
            AND ((decision.decided_at IS NOT NULL AND decision.returned_row IS NULL
              AND quotation.confirmed_version=review.confirmation_version AND quotation.version=(review.snapshot->>'version')::int
              AND quotation.production_order_id=quote.adopted_budget_order_id AND review.revision=quote.adopted_budget_version
              AND NOT EXISTS(SELECT 1 FROM digital_cost_reviews newer WHERE newer.quote_id=review.quote_id AND newer.revision>review.revision))
             OR (quote.adopted_cost_review_id IS NULL AND EXISTS(
               SELECT 1 FROM digital_cost_history h WHERE h.production_order_id=quote.adopted_budget_order_id
                AND h.version=quote.adopted_budget_version AND h.published_at IS NOT NULL)))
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
