-- A decision references exactly one submitted sheet, not the mutable quotation.
ALTER TABLE capability_catalog DISABLE TRIGGER capability_catalog_no_insert;
ALTER TABLE role_capabilities DISABLE TRIGGER role_capabilities_no_insert;
INSERT INTO capability_catalog(capability,display_name,description) VALUES
 ('cost_sheet:review','核价审核','按送审版本审核、退回和导出内部核价单');
INSERT INTO role_capabilities(role_code,capability) VALUES ('finance_director','cost_sheet:review');
ALTER TABLE role_capabilities ENABLE TRIGGER role_capabilities_no_insert;
ALTER TABLE capability_catalog ENABLE TRIGGER capability_catalog_no_insert;

CREATE TABLE digital_cost_reviews (
 review_id uuid PRIMARY KEY,
 quote_id uuid NOT NULL,
 confirmation_version integer NOT NULL,
 revision integer NOT NULL CHECK(revision>0),
 source_id uuid NOT NULL REFERENCES digital_production_sources(source_id),
 submitted_by uuid NOT NULL REFERENCES app_users(id),
 submitted_at timestamptz NOT NULL,
 snapshot jsonb NOT NULL CHECK(jsonb_typeof(snapshot)='object'),
 UNIQUE(quote_id,revision),
 FOREIGN KEY(quote_id,confirmation_version) REFERENCES digital_quotation_versions(quote_id,version)
);
CREATE INDEX digital_cost_review_list ON digital_cost_reviews(submitted_at DESC,review_id);
CREATE TABLE digital_cost_decisions (
 review_id uuid PRIMARY KEY REFERENCES digital_cost_reviews(review_id),
 decided_by uuid NOT NULL REFERENCES app_users(id),
 decided_at timestamptz NOT NULL,
 returned_row text,
 reason text,
 CHECK((returned_row IS NULL AND reason IS NULL) OR
       (returned_row IS NOT NULL AND reason IS NOT NULL AND length(trim(reason)) BETWEEN 1 AND 500))
);
CREATE TRIGGER digital_cost_reviews_immutable BEFORE UPDATE OR DELETE ON digital_cost_reviews
 FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();
CREATE TRIGGER digital_cost_decisions_immutable BEFORE UPDATE OR DELETE ON digital_cost_decisions
 FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();
