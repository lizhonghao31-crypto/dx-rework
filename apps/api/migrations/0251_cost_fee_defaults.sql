-- Pricing duties only. No grant to any existing employee or warehouse operation.
ALTER TABLE business_roles DISABLE TRIGGER business_roles_no_insert;
INSERT INTO business_roles(role_code,display_name,description)
 VALUES ('bonding_worker','压胶师傅','在原二次工艺报价页办理压胶报价');
ALTER TABLE business_roles ENABLE TRIGGER business_roles_no_insert;

ALTER TABLE capability_catalog DISABLE TRIGGER capability_catalog_no_insert;
ALTER TABLE role_capabilities DISABLE TRIGGER role_capabilities_no_insert;
INSERT INTO capability_catalog(capability,display_name,description)
 VALUES ('craft:bonding_quote','压胶报价','仅在原工艺报价入口办理压胶报价');
INSERT INTO role_capabilities(role_code,capability) VALUES ('bonding_worker','craft:bonding_quote');
ALTER TABLE role_capabilities ENABLE TRIGGER role_capabilities_no_insert;
ALTER TABLE capability_catalog ENABLE TRIGGER capability_catalog_no_insert;

CREATE TABLE digital_cost_fee_versions (
 version integer PRIMARY KEY CHECK(version>0),
 amounts jsonb NOT NULL CHECK(jsonb_typeof(amounts)='object'),
 created_by uuid REFERENCES app_users(id),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(version=1 OR created_by IS NOT NULL)
);
INSERT INTO digital_cost_fee_versions(version,amounts) VALUES
 (1,'{"缝纫线":"0.30","运输费":"0.30","纸箱":"0.30","装箱":"0.30","裁剪":"1.00"}');
CREATE TRIGGER digital_cost_fee_versions_immutable BEFORE UPDATE OR DELETE ON digital_cost_fee_versions
 FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- A style and its revisions retain the initial settings. Never backfill older sources.
CREATE TABLE digital_source_cost_fees (
 source_id uuid PRIMARY KEY REFERENCES digital_production_sources(source_id),
 version integer NOT NULL REFERENCES digital_cost_fee_versions(version)
);
CREATE TRIGGER digital_source_cost_fees_immutable BEFORE UPDATE OR DELETE ON digital_source_cost_fees
 FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();
