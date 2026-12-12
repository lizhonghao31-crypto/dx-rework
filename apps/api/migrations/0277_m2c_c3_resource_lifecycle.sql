-- Release 0220 / 0231 / 0260 authority, with explicit signed transition evidence.
-- No existing order/source is inserted or inferred active by this migration.
CREATE TABLE digital_production_resource_lifecycle (
 resource_kind text NOT NULL CHECK(resource_kind IN ('order','source')),
 resource_id uuid NOT NULL,
 order_id uuid GENERATED ALWAYS AS (CASE WHEN resource_kind='order' THEN resource_id END) STORED
   REFERENCES digital_production_orders(production_order_id),
 source_id uuid GENERATED ALWAYS AS (CASE WHEN resource_kind='source' THEN resource_id END) STORED
   REFERENCES digital_production_sources(source_id),
 state text NOT NULL CHECK(state IN ('active','paused','cancelled')),
 change_event_id uuid NOT NULL UNIQUE REFERENCES audit_events(id),
 changed_by uuid NOT NULL REFERENCES app_users(id),
 changed_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 1000),
 PRIMARY KEY(resource_kind,resource_id)
);
CREATE TABLE digital_order_closures (
 production_order_id uuid PRIMARY KEY REFERENCES digital_production_orders(production_order_id),
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 2000),
 outstanding jsonb NOT NULL CHECK(jsonb_typeof(outstanding)='array' AND jsonb_array_length(outstanding)>0),
 source_revision text NOT NULL CHECK(source_revision ~ '^[a-f0-9]{64}$'),
 closed_by uuid NOT NULL REFERENCES app_users(id),
 closed_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 audit_event_id uuid NOT NULL UNIQUE REFERENCES audit_events(id)
);
REVOKE ALL ON digital_production_resource_lifecycle,digital_order_closures FROM PUBLIC;

CREATE FUNCTION guard_c3_resource_lifecycle_evidence() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE evidence audit_events%ROWTYPE;
DECLARE action_name text;
BEGIN
 SELECT * INTO evidence FROM audit_events WHERE id=NEW.change_event_id;
 IF evidence.id IS NULL OR evidence.actor_id IS DISTINCT FROM NEW.changed_by
    OR evidence.entity_id IS DISTINCT FROM NEW.resource_id::text THEN
   RAISE EXCEPTION 'missing authoritative resource lifecycle audit' USING ERRCODE='23514';
 END IF;
 IF TG_OP='UPDATE' AND ((NEW.resource_kind,NEW.resource_id) IS DISTINCT FROM (OLD.resource_kind,OLD.resource_id)
    OR OLD.state='cancelled' OR NEW.change_event_id=OLD.change_event_id) THEN
   RAISE EXCEPTION 'cannot rewrite lifecycle identity or reactivate terminal resource' USING ERRCODE='23514';
 END IF;
 IF evidence.action IN ('digital_development_first_published','digital_order_created') THEN
   IF TG_OP<>'INSERT' OR NEW.state<>'active' OR evidence.entity_type<>'digital_production'
    OR NOT ((NEW.resource_kind='source' AND evidence.action='digital_development_first_published' AND EXISTS(
      SELECT 1 FROM digital_development_first_publications f WHERE f.source_id=NEW.resource_id AND f.event_id=evidence.id))
      OR (NEW.resource_kind='order' AND evidence.action='digital_order_created' AND EXISTS(
      SELECT 1 FROM digital_production_orders o WHERE o.production_order_id=NEW.resource_id AND o.creation_event_id=evidence.id))) THEN
     RAISE EXCEPTION 'activation must be bound to the exact publication/creation audit' USING ERRCODE='23514';
   END IF;
 ELSE
   action_name=CASE NEW.state WHEN 'active' THEN 'resume' WHEN 'paused' THEN 'pause' ELSE 'cancel' END;
   IF evidence.action IS DISTINCT FROM 'digital.resource.lifecycle.'||action_name
    OR evidence.entity_type IS DISTINCT FROM 'digital_production_'||NEW.resource_kind
    OR evidence.after_state->>'state' IS DISTINCT FROM NEW.state
    OR evidence.after_state->>'reason' IS DISTINCT FROM NEW.reason
    OR (NEW.state='active' AND (TG_OP<>'UPDATE' OR OLD.state IS DISTINCT FROM 'paused')) THEN
     RAISE EXCEPTION 'state must follow the audited native lifecycle command' USING ERRCODE='23514';
   END IF;
 END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER digital_c3_resource_lifecycle_provenance BEFORE INSERT OR UPDATE ON digital_production_resource_lifecycle
 FOR EACH ROW EXECUTE FUNCTION guard_c3_resource_lifecycle_evidence();
CREATE TRIGGER digital_c3_resource_lifecycle_no_delete BEFORE DELETE OR TRUNCATE ON digital_production_resource_lifecycle
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();

CREATE FUNCTION guard_c3_special_closure() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT (access_is_root_actor(NEW.closed_by) OR EXISTS(
  SELECT 1 FROM app_users u JOIN user_role_assignments r ON r.user_id=u.id
  JOIN business_roles role ON role.role_code=r.role_code AND role.enabled
  WHERE u.id=NEW.closed_by AND u.enabled AND NOT coalesce((to_jsonb(u)->>'manual_access_disabled')::boolean,false)
    AND r.revoked_at IS NULL AND r.role_code IN ('production_management','owner_group')
    AND EXISTS(SELECT 1 FROM identity_mappings i WHERE i.user_id=u.id AND i.active AND i.employed)))
 OR NOT EXISTS(SELECT 1 FROM audit_events e WHERE e.id=NEW.audit_event_id AND e.actor_id=NEW.closed_by
   AND e.action='digital.order.special_close' AND e.entity_type='digital_production_order'
   AND e.entity_id=NEW.production_order_id::text AND e.after_state->>'revision'=NEW.source_revision
   AND e.after_state->>'reason'=NEW.reason AND e.after_state->'outstanding'=NEW.outstanding)
 THEN RAISE EXCEPTION 'special closure requires live authority and exact audited facts' USING ERRCODE='42501';
 END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER digital_c3_special_closure_authorized BEFORE INSERT ON digital_order_closures
 FOR EACH ROW EXECUTE FUNCTION guard_c3_special_closure();
CREATE TRIGGER digital_c3_special_closure_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON digital_order_closures
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();
