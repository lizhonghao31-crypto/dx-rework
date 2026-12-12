-- C1 native budget handover. No backfill and no change to legacy IE writers.
CREATE TABLE digital_sourcing_budget_bindings (
 sourcing_case_id uuid PRIMARY KEY REFERENCES sourcing_cases(sourcing_case_id),
 production_order_id uuid NOT NULL UNIQUE REFERENCES digital_production_orders(production_order_id),
 budget_version integer NOT NULL,
 quote_id uuid NOT NULL,
 quote_version integer NOT NULL,
 quote_row_id uuid NOT NULL,
 creation_event_id uuid NOT NULL UNIQUE REFERENCES operation_events(event_id),
 UNIQUE(sourcing_case_id,production_order_id),
 FOREIGN KEY(production_order_id,budget_version,quote_id,quote_version)
   REFERENCES digital_budget_versions(production_order_id,version,quote_id,quote_version)
);
CREATE TABLE digital_sourcing_po_bindings (
 sourcing_case_id uuid NOT NULL,
 position integer NOT NULL,
 production_order_id uuid NOT NULL,
 line_id uuid NOT NULL UNIQUE,
 factory_delivery_date date NOT NULL,
 PRIMARY KEY(sourcing_case_id,position),
 FOREIGN KEY(sourcing_case_id,position) REFERENCES sourcing_case_lines(sourcing_case_id,position),
 FOREIGN KEY(sourcing_case_id,production_order_id) REFERENCES digital_sourcing_budget_bindings(sourcing_case_id,production_order_id),
 FOREIGN KEY(production_order_id,line_id) REFERENCES digital_production_po_lines(production_order_id,line_id)
);
ALTER TABLE sourcing_ie_quotes ADD COLUMN adopted_digital_budget_case_id uuid REFERENCES digital_sourcing_budget_bindings(sourcing_case_id),
 ADD CONSTRAINT sourcing_adopted_ie_exact_case CHECK(adopted_digital_budget_case_id IS NULL OR adopted_digital_budget_case_id=sourcing_case_id);
CREATE UNIQUE INDEX sourcing_single_adopted_ie_quote ON sourcing_ie_quotes(adopted_digital_budget_case_id) WHERE adopted_digital_budget_case_id IS NOT NULL;
ALTER TABLE sourcing_case_transitions DROP CONSTRAINT sourcing_case_transitions_business_action_check;
ALTER TABLE sourcing_case_transitions ADD CONSTRAINT sourcing_case_transitions_business_action_check CHECK(business_action IN (
  'created','returned_to_merchandiser','correction_submitted','contract_content_revised',
  'ie_price_quoted','management_decision_recorded','owner_approved','owner_rejected','contract_recorded','contract_stage_retired',
  'factory_change_requested','factory_change_approved','factory_change_rejected','factory_change_effective',
  'finance_matched','finance_difference','exception_reopened_for_contract','exception_reopened_for_reconciliation',
  'exception_closed','price_reapplication_effective','created_with_ie_basis'
));

CREATE FUNCTION guard_c1_sourcing_po_bindings() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(
  SELECT 1 FROM sourcing_cases s
  JOIN digital_production_orders o ON o.production_order_id=NEW.production_order_id
  JOIN digital_commercial_order_rules r ON r.production_order_id=o.production_order_id AND r.workbench_commercial_policy='designer_quote_v1'
  JOIN digital_budget_preparations prep ON prep.production_order_id=o.production_order_id AND prep.budget_version=NEW.budget_version
  JOIN operation_events e ON e.event_id=NEW.creation_event_id AND e.event_id=s.operation_event_id
  JOIN sourcing_case_transitions t ON t.sourcing_case_id=s.sourcing_case_id AND t.sequence=1 AND t.business_action='created_with_ie_basis'
  WHERE s.sourcing_case_id=NEW.sourcing_case_id
    AND (s.created_by=o.primary_merchandiser_id OR access_is_root_actor(s.created_by))
    AND e.after_state->'digitalBudget'->>'productionOrderId'=o.production_order_id::text
    AND o.line_count=(SELECT count(*) FROM digital_sourcing_po_bindings p WHERE p.sourcing_case_id=s.sourcing_case_id)
    AND o.line_count=(SELECT count(*) FROM sourcing_case_lines line WHERE line.sourcing_case_id=s.sourcing_case_id)
    AND NOT EXISTS (
      SELECT 1 FROM digital_sourcing_po_bindings p
      JOIN sourcing_case_lines line ON line.sourcing_case_id=p.sourcing_case_id AND line.position=p.position
      JOIN digital_production_po_lines po ON po.line_id=p.line_id
      WHERE p.sourcing_case_id=s.sourcing_case_id
        AND (po.position<>line.position OR po.formal_style_no IS DISTINCT FROM line.style_no OR po.color<>line.color
          OR line.quantity<>(SELECT sum(sz.quantity) FROM digital_production_po_sizes sz WHERE sz.line_id=po.line_id)
          OR p.factory_delivery_date NOT BETWEEN s.estimated_cut_piece_send_date AND po.customer_warehouse_arrival_date)
    )
    AND s.delivery_date=(SELECT min(p.factory_delivery_date) FROM digital_sourcing_po_bindings p WHERE p.sourcing_case_id=s.sourcing_case_id)
 ) THEN RAISE EXCEPTION 'sourcing requires the original entire PO set and exact published budget' USING ERRCODE='23514'; END IF;
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER c1_sourcing_binding_complete AFTER INSERT ON digital_sourcing_budget_bindings
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION guard_c1_sourcing_po_bindings();
CREATE FUNCTION guard_c1_sourcing_po_open() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM sourcing_case_transitions WHERE sourcing_case_id=NEW.sourcing_case_id) THEN
  RAISE EXCEPTION 'cannot append a PO after sourcing creation' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER c1_sourcing_po_open BEFORE INSERT ON digital_sourcing_po_bindings
 FOR EACH ROW EXECUTE FUNCTION guard_c1_sourcing_po_open();
CREATE TRIGGER c1_sourcing_budget_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON digital_sourcing_budget_bindings
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();
CREATE TRIGGER c1_sourcing_po_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON digital_sourcing_po_bindings
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();
REVOKE ALL ON digital_sourcing_budget_bindings,digital_sourcing_po_bindings FROM PUBLIC;

CREATE FUNCTION guard_c1_sourcing_adopted_ie() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE adopter uuid;
BEGIN
 SELECT s.created_by INTO adopter FROM digital_sourcing_budget_bindings link
 JOIN sourcing_cases s USING(sourcing_case_id)
 JOIN digital_production_orders o USING(production_order_id)
 JOIN digital_budget_versions budget ON budget.production_order_id=o.production_order_id AND budget.version=link.budget_version
 JOIN digital_budget_documents d ON d.production_order_id=o.production_order_id AND d.version=budget.version AND d.status='published' AND d.document=budget.document
 JOIN digital_quotation_documents q ON q.production_order_id=o.production_order_id AND q.source_id=o.source_id
  AND q.quote_id=budget.quote_id AND q.version=budget.quote_version AND q.confirmed_version=q.version
 JOIN digital_quotation_versions v ON v.quote_id=q.quote_id AND v.version=q.version AND v.customer_code=o.customer_code
 CROSS JOIN LATERAL jsonb_array_elements(v.document->'rows') AS item(row)
 WHERE link.sourcing_case_id=NEW.sourcing_case_id AND s.order_quantity=NEW.quantity AND NEW.quote_version=1
  AND s.daxing_unit_price=NEW.unit_price AND (budget.document->>'outsourcingUnitPrice')::numeric=NEW.unit_price
  AND item.row->>'rowId'=link.quote_row_id::text AND item.row->>'unit'='件' AND item.row->>'consumption'='1'
  AND (item.row->>'unitPrice')::numeric=NEW.unit_price
  AND v.assembly->'rows'->(link.quote_row_id::text)->>'kind'='ie'
  AND v.assembly->'rows'->(link.quote_row_id::text)->>'sourceRef'='ie:processing'
  AND v.price_sources->(link.quote_row_id::text)->>'actorId'=NEW.quoted_by::text
  AND (v.price_sources->(link.quote_row_id::text)->>'recordedAt')::timestamptz=NEW.quoted_at
  AND NOT EXISTS (SELECT 1 FROM sourcing_case_transitions WHERE sourcing_case_id=NEW.sourcing_case_id);
 IF adopter IS NULL THEN RAISE EXCEPTION 'adopted IE must match its confirmed source price, actor, time and budget' USING ERRCODE='23514'; END IF;
 PERFORM sourcing_require_operation_event(NEW.operation_event_id,NEW.request_id,adopter,
  'sourcing.ie_basis.adopt','sourcing:inquiry:create',NEW.sourcing_case_id,NEW.quote_reason);
 RETURN NEW;
END $$;
DROP TRIGGER sourcing_ie_quotes_guard_insert ON sourcing_ie_quotes;
CREATE TRIGGER sourcing_ie_quotes_guard_insert BEFORE INSERT ON sourcing_ie_quotes FOR EACH ROW
 WHEN (NEW.adopted_digital_budget_case_id IS NULL) EXECUTE FUNCTION guard_sourcing_ie_quote_insert();
CREATE TRIGGER c1_sourcing_adopted_ie_guard BEFORE INSERT ON sourcing_ie_quotes FOR EACH ROW
 WHEN (NEW.adopted_digital_budget_case_id IS NOT NULL) EXECUTE FUNCTION guard_c1_sourcing_adopted_ie();

CREATE FUNCTION guard_c1_sourcing_initial_transition() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.sequence<>1 OR NEW.from_status IS NOT NULL OR NEW.to_status<>'pending_management_decision' OR NOT EXISTS (
  SELECT 1 FROM digital_sourcing_budget_bindings link JOIN sourcing_cases s USING(sourcing_case_id)
  JOIN sourcing_ie_quotes ie ON ie.adopted_digital_budget_case_id=s.sourcing_case_id
  WHERE s.sourcing_case_id=NEW.sourcing_case_id AND s.operation_event_id=NEW.operation_event_id
    AND ie.quantity=(SELECT sum(l.quantity) FROM sourcing_ie_quote_lines l WHERE l.sourcing_ie_quote_id=ie.sourcing_ie_quote_id AND l.unit_price=ie.unit_price)
    AND NOT EXISTS (SELECT 1 FROM sourcing_case_transitions t WHERE t.sourcing_case_id=NEW.sourcing_case_id)
 ) THEN RAISE EXCEPTION 'sourcing creation needs the original audited IE basis and all PO prices' USING ERRCODE='23514'; END IF;
 PERFORM sourcing_require_operation_event(NEW.operation_event_id,NEW.request_id,NEW.actor_id,
  'sourcing.case.create','sourcing:inquiry:create',NEW.sourcing_case_id,NEW.transition_reason);
 RETURN NEW;
END $$;
DROP TRIGGER sourcing_transitions_guard_insert ON sourcing_case_transitions;
CREATE TRIGGER sourcing_transitions_guard_insert BEFORE INSERT ON sourcing_case_transitions FOR EACH ROW
 WHEN (NEW.business_action<>'created_with_ie_basis') EXECUTE FUNCTION guard_sourcing_transition_insert();
CREATE TRIGGER c1_sourcing_initial_transition_guard BEFORE INSERT ON sourcing_case_transitions FOR EACH ROW
 WHEN (NEW.business_action='created_with_ie_basis') EXECUTE FUNCTION guard_c1_sourcing_initial_transition();

CREATE OR REPLACE FUNCTION require_sourcing_case_initial_transition() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS (
  SELECT 1 FROM sourcing_case_transitions t WHERE t.sourcing_case_id=NEW.sourcing_case_id AND t.sequence=1
   AND t.operation_event_id=NEW.operation_event_id
   AND ((t.business_action='created' AND t.to_status='pending_ie_quote')
    OR (t.business_action='created_with_ie_basis' AND t.to_status='pending_management_decision'))
 ) THEN RAISE EXCEPTION 'sourcing case requires its audited initial transition' USING ERRCODE='55000'; END IF;
 RETURN NEW;
END $$;
