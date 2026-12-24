-- A null scope denotes the original, undivided material suppliers.
ALTER TABLE supplier_catalog_versions ADD COLUMN supply_scope text[]
 CHECK (supply_scope IS NULL OR supply_scope IN (ARRAY['面料'], ARRAY['辅料'], ARRAY['面料','辅料'], ARRAY['辅料','面料']));

ALTER TABLE auxiliary_catalog_items ADD COLUMN material_profile jsonb;
ALTER TABLE auxiliary_catalog_versions ADD COLUMN material_profile jsonb;
DROP INDEX auxiliary_catalog_current_combination;
CREATE UNIQUE INDEX auxiliary_catalog_current_combination
 ON auxiliary_catalog_items((coalesce(material_profile->>'kind','辅料')),lower(btrim(name)),lower(btrim(specification)),lower(btrim(supplier)))
 WHERE active AND merged_into IS NULL;

CREATE TABLE material_pack_versions (
 pack_id uuid NOT NULL, version integer NOT NULL CHECK(version>0),
 customer_code text NOT NULL REFERENCES digital_production_customers(code),
 name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 100),
 lines jsonb NOT NULL CHECK(jsonb_typeof(lines)='array' AND jsonb_array_length(lines)>0),
 operation_event_id uuid NOT NULL UNIQUE REFERENCES operation_events(event_id),
 PRIMARY KEY(pack_id,version)
);
CREATE TRIGGER material_pack_version_immutable BEFORE UPDATE OR DELETE ON material_pack_versions
 FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

CREATE OR REPLACE VIEW current_supplier_catalog AS
  SELECT DISTINCT ON (item.supplier_id)
    item.supplier_id,
    item.supplier_code,
    item.supplier_type,
    version.version,
    version.supplier_name,
    version.active,
    version.created_at,
    version.notes,
    version.contact_person,
    version.contact_phone,
    version.address,
    COALESCE(NULLIF(btrim(version.contract_entity_name),''),version.supplier_name) AS contract_entity_name,
    version.party_b_representative,
    version.payee_name,
    version.bank_account,
    version.bank_name,
    version.supported_crafts,
    version.daily_capacity,
    version.change_reason,
    version.changed_by,version.supply_scope
  FROM supplier_catalog_items item
  JOIN supplier_catalog_versions version ON version.supplier_id=item.supplier_id
  ORDER BY item.supplier_id,version.version DESC;
