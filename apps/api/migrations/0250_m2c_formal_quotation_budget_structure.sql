-- Release 0226/0267/0288 native commercial facts, only for the explicit
-- source-born C1 prerequisite. No sourcing/cutting/notification work or
-- legacy budget enrollments; do not backfill existing source quotation rows.

ALTER TABLE digital_production_orders ADD UNIQUE(production_order_id,source_id);
ALTER TABLE digital_production_orders ADD UNIQUE(production_order_id,customer_code);

CREATE TABLE digital_commercial_order_rules (
 production_order_id uuid PRIMARY KEY REFERENCES digital_production_orders(production_order_id),
 policy text NOT NULL DEFAULT 'quote_v1' CHECK(policy='quote_v1'),
 workbench_commercial_policy text NOT NULL DEFAULT 'designer_quote_v1'
  CHECK(workbench_commercial_policy='designer_quote_v1'),
 adopted_by uuid NOT NULL REFERENCES app_users(id),
 adopted_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE FUNCTION enroll_c1_customer_quotation_policy() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO digital_commercial_order_rules(production_order_id,adopted_by) VALUES(NEW.production_order_id,NEW.created_by);
 RETURN NEW;
END $$;
CREATE TRIGGER digital_customer_quotation_policy AFTER INSERT ON digital_production_orders
 FOR EACH ROW EXECUTE FUNCTION enroll_c1_customer_quotation_policy();
CREATE TRIGGER digital_commercial_rule_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON digital_commercial_order_rules
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();

-- 0245's existing M2B source quote stays the same row. It can acquire one
-- matching formal root, never another source, and must stay unconfirmed
-- until a version on the exact order/customer was actually recorded.
ALTER TABLE digital_quotation_documents
 DROP CONSTRAINT digital_quotation_documents_production_order_id_check,
 DROP CONSTRAINT digital_quotation_documents_confirmed_version_check,
 ADD CONSTRAINT digital_quotation_same_formal_source
  FOREIGN KEY(production_order_id,source_id) REFERENCES digital_production_orders(production_order_id,source_id),
 ADD CONSTRAINT digital_quotation_source_confirmation_boundary
  CHECK(confirmed_version IS NULL OR (production_order_id IS NOT NULL AND confirmed_version BETWEEN 1 AND version)),
 ADD CONSTRAINT digital_quotation_formal_quote_unique UNIQUE(production_order_id,quote_id),
 ADD CONSTRAINT digital_quotation_single_formal_order UNIQUE(production_order_id);

CREATE FUNCTION guard_c1_quotation_resource() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.quote_id IS DISTINCT FROM OLD.quote_id OR NEW.source_id IS DISTINCT FROM OLD.source_id OR
    (OLD.production_order_id IS NOT NULL AND NEW.production_order_id IS DISTINCT FROM OLD.production_order_id)
 THEN RAISE EXCEPTION 'quotation resource cannot be rebound' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER digital_quotation_resource_guard BEFORE UPDATE ON digital_quotation_documents
 FOR EACH ROW EXECUTE FUNCTION guard_c1_quotation_resource();

CREATE TABLE digital_quotation_versions (
 quote_id uuid NOT NULL, version integer NOT NULL CHECK(version>0),
 production_order_id uuid NOT NULL, customer_code text NOT NULL,
 document jsonb NOT NULL CHECK(jsonb_typeof(document)='object'),
 assignments jsonb NOT NULL CHECK(jsonb_typeof(assignments)='array'),
 consumption_sources jsonb NOT NULL CHECK(jsonb_typeof(consumption_sources)='object'),
 price_sources jsonb NOT NULL CHECK(jsonb_typeof(price_sources)='object'),
 assembly jsonb NOT NULL CHECK(jsonb_typeof(assembly)='object'),
 workbench_pricing jsonb NOT NULL CHECK(jsonb_typeof(workbench_pricing)='object'),
 confirmation jsonb NOT NULL CHECK(jsonb_typeof(confirmation)='object'),
 confirmed_quote_total numeric(44,12) NOT NULL CHECK(confirmed_quote_total>=0),
 confirmed_by_internal uuid NOT NULL REFERENCES app_users(id),
 recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 FOREIGN KEY(production_order_id,customer_code) REFERENCES digital_production_orders(production_order_id,customer_code),
 FOREIGN KEY(production_order_id,quote_id) REFERENCES digital_quotation_documents(production_order_id,quote_id),
 CHECK(coalesce(confirmed_quote_total=(confirmation->>'customerConfirmedTotal')::numeric,false)),
 CHECK(coalesce(customer_code=confirmation->>'customerCode',false)),
 CHECK(coalesce(confirmation->>'sourceField'='customerConfirmedTotal' AND
   confirmation->>'sourceKind'='explicit_customer_confirmation' AND confirmation->>'templateVersion'='online-quotation-v1',false)),
 PRIMARY KEY(quote_id,version)
);
ALTER TABLE digital_quotation_documents ADD CONSTRAINT quotation_confirmed_version_fk
 FOREIGN KEY(quote_id,confirmed_version) REFERENCES digital_quotation_versions(quote_id,version);
CREATE TRIGGER digital_quotation_version_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON digital_quotation_versions
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();

CREATE TABLE digital_budget_quote_conversions (
 production_order_id uuid NOT NULL REFERENCES digital_commercial_order_rules(production_order_id),
 quote_id uuid NOT NULL, quote_version integer NOT NULL, created_budget_version integer NOT NULL CHECK(created_budget_version>0),
 created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(production_order_id,quote_id,quote_version),
 FOREIGN KEY(production_order_id,quote_id) REFERENCES digital_quotation_documents(production_order_id,quote_id),
 FOREIGN KEY(quote_id,quote_version) REFERENCES digital_quotation_versions(quote_id,version)
);
CREATE TRIGGER digital_budget_conversion_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON digital_budget_quote_conversions
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();

CREATE TABLE digital_budget_versions (
 production_order_id uuid NOT NULL REFERENCES digital_commercial_order_rules(production_order_id),
 version integer NOT NULL CHECK(version>0),
 document jsonb NOT NULL CHECK(jsonb_typeof(document)='object'),
 totals jsonb NOT NULL CHECK(jsonb_typeof(totals)='object'),
 published_by uuid NOT NULL REFERENCES app_users(id), published_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 quote_id uuid NOT NULL, quote_version integer NOT NULL,
 budget_comparable_total numeric(44,12) NOT NULL,
 confirmed_quote_total numeric(44,12) NOT NULL,
 CHECK(budget_comparable_total>=0 AND confirmed_quote_total>=budget_comparable_total),
 PRIMARY KEY(production_order_id,version),
 UNIQUE(production_order_id,version,quote_id,quote_version),
 FOREIGN KEY(production_order_id,quote_id,quote_version)
  REFERENCES digital_budget_quote_conversions(production_order_id,quote_id,quote_version)
);
CREATE FUNCTION guard_c1_customer_quotation_budget_publication() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(
   SELECT 1 FROM digital_quotation_documents q
      JOIN digital_quotation_versions v ON v.quote_id=q.quote_id AND v.version=q.confirmed_version
      JOIN digital_production_orders o ON o.production_order_id=q.production_order_id AND o.customer_code=v.customer_code
   WHERE q.production_order_id=NEW.production_order_id AND q.quote_id=NEW.quote_id
     AND q.version=q.confirmed_version AND q.confirmed_version=NEW.quote_version
     AND v.confirmed_quote_total=NEW.confirmed_quote_total
 ) THEN RAISE EXCEPTION 'new budget requires current confirmed customer quotation within limit' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER customer_quotation_budget_publication BEFORE INSERT ON digital_budget_versions
 FOR EACH ROW EXECUTE FUNCTION guard_c1_customer_quotation_budget_publication();
CREATE TRIGGER digital_budget_versions_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON digital_budget_versions
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();

CREATE TABLE digital_budget_documents (
 production_order_id uuid PRIMARY KEY REFERENCES digital_commercial_order_rules(production_order_id),
 version integer NOT NULL CHECK(version>0), status text NOT NULL CHECK(status IN ('draft','published')),
 document jsonb NOT NULL CHECK(jsonb_typeof(document)='object'),
 updated_by uuid NOT NULL REFERENCES app_users(id), updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 published_at timestamptz,
 published_version integer GENERATED ALWAYS AS (CASE WHEN status='published' THEN version END) STORED,
 quote_id uuid NOT NULL, quote_version integer NOT NULL,
 CHECK((status='published')=(published_at IS NOT NULL)),
 FOREIGN KEY(production_order_id,quote_id,quote_version)
  REFERENCES digital_budget_quote_conversions(production_order_id,quote_id,quote_version),
 FOREIGN KEY(production_order_id,published_version,quote_id,quote_version)
  REFERENCES digital_budget_versions(production_order_id,version,quote_id,quote_version)
);
REVOKE ALL ON digital_commercial_order_rules,digital_quotation_versions,digital_budget_quote_conversions,
 digital_budget_documents,digital_budget_versions FROM PUBLIC;
