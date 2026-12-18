-- PR09-C. One value per PO. Version zero retains unverified history only.
-- Lock both facts and projections until the DDL and ledger commit together.
LOCK TABLE digital_production_po_lines IN ACCESS EXCLUSIVE MODE;
LOCK TABLE digital_po_date_changes IN SHARE MODE;
DO $$
BEGIN
 IF EXISTS (
   SELECT 1 FROM digital_production_po_lines p
   WHERE (p.customer_date_version = 0 AND (p.customer_warehouse_arrival_date IS NOT NULL OR p.customer_date_source IS NOT NULL))
      OR (p.customer_date_version > 0 AND NOT EXISTS (
         SELECT 1 FROM digital_po_date_changes f
         WHERE f.line_id=p.line_id AND f.date_kind='customer' AND f.version=p.customer_date_version
           AND f.new_date=p.customer_warehouse_arrival_date AND f.source=p.customer_date_source))
      OR (p.delivery_date IS NOT NULL AND p.customer_warehouse_arrival_date IS NOT NULL
         AND p.delivery_date<>p.customer_warehouse_arrival_date AND NOT EXISTS (
           SELECT 1 FROM digital_po_date_changes f
           WHERE f.line_id=p.line_id AND f.date_kind='customer' AND f.new_date=p.delivery_date))
 ) THEN
   RAISE EXCEPTION 'PO_DATE_CONFLICT: review unaccounted dates before removing the old field' USING ERRCODE='23514';
 END IF;
END;
$$;

-- A version-zero value is still available for the original application and audit.
-- Never infer approval or a PO date from the contract date. No triggers are disabled.
ALTER TABLE digital_production_po_lines DROP CONSTRAINT digital_po_factory_before_customer;
ALTER TABLE digital_production_po_lines RENAME COLUMN customer_warehouse_arrival_date TO customer_delivery_date;
ALTER TABLE digital_production_po_lines ALTER COLUMN customer_delivery_date TYPE date
 USING COALESCE(customer_delivery_date, delivery_date);
ALTER TABLE digital_production_po_lines ADD CONSTRAINT digital_po_factory_before_customer CHECK (
 customer_date_version=0 OR factory_delivery_date IS NULL OR customer_delivery_date IS NULL
 OR factory_delivery_date<=customer_delivery_date);
ALTER TABLE digital_production_po_lines DROP COLUMN delivery_date;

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
 current_date_value:=CASE NEW.date_kind WHEN 'customer' THEN CASE WHEN line.customer_date_version>0 THEN line.customer_delivery_date END ELSE line.factory_delivery_date END;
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
     OR NEW.new_date::text IS DISTINCT FROM (CASE
       WHEN (approval.after_state->'lines'->(line.position-1)) ? 'customerDeliveryDate'
         THEN approval.after_state->'lines'->(line.position-1)->>'customerDeliveryDate'
       WHEN (approval.after_state->'lines'->(line.position-1)) ? 'customerWarehouseArrivalDate'
         THEN approval.after_state->'lines'->(line.position-1)->>'customerWarehouseArrivalDate'
       ELSE approval.after_state->'lines'->(line.position-1)->>'deliveryDate' END) THEN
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

CREATE OR REPLACE FUNCTION guard_digital_po_date_commit() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE current_version integer; current_value date;
BEGIN
 SELECT CASE NEW.date_kind WHEN 'customer' THEN customer_date_version ELSE factory_date_version END,
        CASE NEW.date_kind WHEN 'customer' THEN customer_delivery_date ELSE factory_delivery_date END
 INTO current_version,current_value FROM digital_production_po_lines WHERE line_id=NEW.line_id;
 IF current_version IS NULL OR current_version<NEW.version
   OR (current_version=NEW.version AND current_value IS DISTINCT FROM NEW.new_date) THEN
   RAISE EXCEPTION 'appended PO date fact must become effective in the same transaction' USING ERRCODE='55000';
 END IF;
 RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION guard_digital_po_date_effective() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='INSERT' THEN
   IF NEW.customer_delivery_date IS NOT NULL OR NEW.factory_delivery_date IS NOT NULL
     OR NEW.customer_date_version<>0 OR NEW.factory_date_version<>0
     OR NEW.customer_date_source IS NOT NULL OR NEW.factory_date_source IS NOT NULL THEN
     RAISE EXCEPTION 'effective PO dates must be initialized by audited facts' USING ERRCODE='55000';
   END IF;
 ELSE
   IF ROW(NEW.customer_delivery_date,NEW.customer_date_version,NEW.customer_date_source)
     IS DISTINCT FROM ROW(OLD.customer_delivery_date,OLD.customer_date_version,OLD.customer_date_source)
     AND NOT EXISTS(SELECT 1 FROM digital_po_date_changes fact WHERE fact.line_id=NEW.line_id
       AND fact.date_kind='customer' AND fact.version=OLD.customer_date_version+1
       AND NEW.customer_date_version=fact.version AND fact.old_date IS NOT DISTINCT FROM (CASE WHEN OLD.customer_date_version>0 THEN OLD.customer_delivery_date END)
       AND fact.new_date=NEW.customer_delivery_date AND fact.source=NEW.customer_date_source) THEN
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
