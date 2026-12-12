-- First native production-instruction draft only (Release 0227 document shape).
-- No publication, existing order/role mutation, task, backfill, or data copied.
CREATE TABLE digital_instruction_documents (
 production_order_id uuid PRIMARY KEY REFERENCES digital_production_orders(production_order_id),
 version integer NOT NULL CHECK(version>0), order_version integer NOT NULL CHECK(order_version>0),
 document jsonb NOT NULL CHECK(jsonb_typeof(document)='object'),
 source_round integer NOT NULL CHECK(source_round>0), source_version integer NOT NULL CHECK(source_version>0),
 updated_by uuid NOT NULL REFERENCES app_users(id), updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
REVOKE ALL ON digital_instruction_documents FROM PUBLIC;
