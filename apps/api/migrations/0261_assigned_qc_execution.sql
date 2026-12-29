-- Keep existing reporter and Root execution rights. The same active assignment
-- and factory predicate as the QC quantity ledger also authorizes finish/ship.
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
   AND sourcing_production_factory_reporter_allowed(NEW.actor_id,NEW.production_order_id,NEW.factory_decision_id)) OR
  (audit.authorization_capability='qc-production-progress' AND audit.actor_roles @> ARRAY['quality_control']::text[]
   AND digital_qc_report_allowed(NEW.actor_id,NEW.production_order_id,NEW.factory_decision_id)))
 THEN RAISE EXCEPTION 'production execution requires reporter scope and valid business date' USING ERRCODE='55000'; END IF;
 RETURN NEW;
END; $$;
