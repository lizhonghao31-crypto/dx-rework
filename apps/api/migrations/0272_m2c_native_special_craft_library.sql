-- Structural subset of the original catalogue. No Release items or accounts.
CREATE TABLE digital_special_craft_versions (
 craft_id uuid NOT NULL,
 version integer NOT NULL CHECK(version>0),
 definition jsonb NOT NULL CHECK(jsonb_typeof(definition)='object'),
 created_by uuid NOT NULL REFERENCES app_users(id),
 recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(craft_id,version)
);
CREATE TABLE digital_special_craft_heads (
 craft_id uuid PRIMARY KEY,
 current_version integer NOT NULL CHECK(current_version>0),
 FOREIGN KEY(craft_id,current_version) REFERENCES digital_special_craft_versions(craft_id,version)
);
CREATE TRIGGER native_special_craft_versions_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON digital_special_craft_versions
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();
CREATE TRIGGER native_special_craft_heads_no_delete BEFORE DELETE OR TRUNCATE ON digital_special_craft_heads
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();
REVOKE ALL ON digital_special_craft_versions,digital_special_craft_heads FROM PUBLIC;
