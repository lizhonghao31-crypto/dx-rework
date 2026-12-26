-- The receipt stream remains the purchase evidence. These movements only
-- allocate real stock. All amounts here are in the original stock unit.
CREATE TABLE digital_accessory_movements (
 movement_id uuid PRIMARY KEY,
 lot_id uuid NOT NULL,
 sku text NOT NULL,
 source_id uuid NOT NULL REFERENCES digital_production_sources(source_id),
 material_id uuid NOT NULL,
 line_id uuid,
 kind text NOT NULL CHECK (kind IN ('receipt','hold','release','issue','return','rebind')),
 amount numeric(42,12) NOT NULL CHECK (amount >= 0),
 evidence jsonb NOT NULL CHECK (jsonb_typeof(evidence)='object'),
 actor_id uuid NOT NULL REFERENCES app_users(id),
 sequence bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
 recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX digital_accessory_supply ON digital_accessory_movements(sku,lot_id);
CREATE INDEX digital_accessory_owner ON digital_accessory_movements(source_id,material_id);
CREATE UNIQUE INDEX digital_accessory_one_receipt ON digital_accessory_movements
 ((evidence->>'recordId'),(evidence->>'version')) WHERE kind='receipt';
CREATE TRIGGER digital_accessory_movements_immutable BEFORE UPDATE OR DELETE ON digital_accessory_movements
 FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- Freeze the conversion and cost at purchase, before the catalog can change.
CREATE TABLE digital_accessory_origins (
 record_id uuid NOT NULL,
 version integer NOT NULL,
 source_id uuid NOT NULL REFERENCES digital_production_sources(source_id),
 material_id uuid NOT NULL,
 product jsonb NOT NULL CHECK (jsonb_typeof(product)='object'),
 PRIMARY KEY(record_id,version,material_id)
);
CREATE TRIGGER digital_accessory_origins_immutable BEFORE UPDATE OR DELETE ON digital_accessory_origins
 FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();
