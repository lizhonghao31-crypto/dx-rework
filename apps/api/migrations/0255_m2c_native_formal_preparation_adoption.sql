-- Original Release order-side adoption on creation. No material, inspection,
-- closing or completion evidence is created by adoption. No history backfill.
CREATE TABLE digital_preparation_rule_adoptions (
 adoption_id uuid PRIMARY KEY, resource_kind text NOT NULL CHECK(resource_kind='order'),
 resource_id uuid NOT NULL REFERENCES digital_production_orders(production_order_id),
 revision integer NOT NULL CHECK(revision=1),
 rule_version text NOT NULL CHECK(rule_version='production-readiness-20261101'),
 basis_revision text NOT NULL, reason text NOT NULL, standards jsonb NOT NULL CHECK(jsonb_typeof(standards)='object'),
 acknowledged_by uuid NOT NULL REFERENCES app_users(id), adopted_by uuid NOT NULL REFERENCES app_users(id),
 creation_event_id uuid NOT NULL UNIQUE REFERENCES audit_events(id), business_time jsonb NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(resource_kind,resource_id,revision)
);
CREATE FUNCTION guard_native_formal_preparation_adoption() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(
   SELECT 1 FROM digital_production_orders o JOIN audit_events e ON e.id=o.creation_event_id
   WHERE o.production_order_id=NEW.resource_id AND e.id=NEW.creation_event_id
     AND e.entity_id=NEW.resource_id::text AND e.action='digital_order_created'
     AND e.actor_id=NEW.adopted_by AND e.actor_id=NEW.acknowledged_by
     AND NEW.basis_revision='creation:'||e.id::text
 ) THEN RAISE EXCEPTION 'preparation enrollment needs its original creation event' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER native_formal_preparation_adoption_identity BEFORE INSERT ON digital_preparation_rule_adoptions
 FOR EACH ROW EXECUTE FUNCTION guard_native_formal_preparation_adoption();
CREATE TRIGGER native_formal_preparation_adoption_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON digital_preparation_rule_adoptions
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();
REVOKE ALL ON digital_preparation_rule_adoptions FROM PUBLIC;
