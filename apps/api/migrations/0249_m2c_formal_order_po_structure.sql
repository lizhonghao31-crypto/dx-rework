-- Formal conversion of the existing native first-development route only.
-- Prospective identities from Release 0218 / 0237. No backfill, no task
-- allocation, no older order or role changes, and no sourcing side effects.
CREATE TABLE digital_production_orders (
 production_order_id uuid PRIMARY KEY REFERENCES production_order_roots(production_order_id),
 source_id uuid NOT NULL UNIQUE REFERENCES digital_development_first_publications(source_id),
 source_version integer NOT NULL CHECK(source_version>0),
 source_round integer NOT NULL CHECK(source_round=1),
 customer_code text NOT NULL REFERENCES digital_production_customers(code),
 product_group text NOT NULL CHECK(product_group IN ('男装','女装','男童','女童')),
 design_style_no text NOT NULL CHECK(length(btrim(design_style_no)) BETWEEN 1 AND 100),
 temporary_style_no text,
 order_date date NOT NULL, contract_delivery_date date,
 sales_year integer CHECK(sales_year BETWEEN 1000 AND 9999),
 sales_series text CHECK(sales_series ~ '^P(0[1-9]|1[0-2])$'),
 requires_color_matching boolean,
 primary_merchandiser_id uuid NOT NULL REFERENCES app_users(id),
 created_by uuid NOT NULL REFERENCES app_users(id), created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
 creation_hash text NOT NULL CHECK(creation_hash ~ '^[a-f0-9]{64}$'),
 creation_event_id uuid NOT NULL UNIQUE REFERENCES audit_events(id),
 line_count integer NOT NULL CHECK(line_count BETWEEN 1 AND 50),
 version integer NOT NULL DEFAULT 1 CHECK(version=1),
 notification_policy text NOT NULL DEFAULT 'IN_APP_ONLY' CHECK(notification_policy='IN_APP_ONLY')
);
CREATE UNIQUE INDEX digital_production_orders_design_no_unique
 ON digital_production_orders(translate(btrim(design_style_no),'ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz'));
CREATE INDEX digital_production_orders_creator_idx ON digital_production_orders(created_by,created_at DESC,production_order_id);
CREATE INDEX digital_production_orders_merch_idx ON digital_production_orders(primary_merchandiser_id,created_at DESC,production_order_id);

CREATE TABLE digital_production_po_lines (
 line_id uuid PRIMARY KEY, production_order_id uuid NOT NULL REFERENCES digital_production_orders(production_order_id),
 position integer NOT NULL CHECK(position BETWEEN 1 AND 50), po_number text, formal_style_no text, temporary_style_no text,
 color text NOT NULL CHECK(length(btrim(color)) BETWEEN 1 AND 100), color_foreign text,
 delivery_date date, customer_warehouse_arrival_date date NOT NULL,
 customer_date_version integer NOT NULL DEFAULT 1 CHECK(customer_date_version=1),
 customer_date_source text NOT NULL DEFAULT 'initial_po' CHECK(customer_date_source='initial_po'),
 size_count integer NOT NULL CHECK(size_count BETWEEN 1 AND 50),
 UNIQUE(production_order_id,position), UNIQUE(production_order_id,line_id),
 CHECK(po_number IS NOT DISTINCT FROM formal_style_no),
 CHECK(po_number IS NULL OR length(btrim(po_number)) BETWEEN 1 AND 100),
 CHECK(delivery_date IS NULL OR delivery_date=customer_warehouse_arrival_date)
);
CREATE UNIQUE INDEX digital_production_po_color_unique ON digital_production_po_lines(production_order_id,lower(btrim(color)));
CREATE UNIQUE INDEX digital_production_po_initial_identity_unique ON digital_production_po_lines
 (production_order_id,translate(btrim(po_number),'ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz')) WHERE po_number IS NOT NULL;
CREATE TABLE digital_production_po_sizes (
 line_id uuid NOT NULL REFERENCES digital_production_po_lines(line_id),
 size text NOT NULL CHECK(length(btrim(size)) BETWEEN 1 AND 100 AND size=btrim(size)),
 quantity integer NOT NULL CHECK(quantity BETWEEN 1 AND 10000000), PRIMARY KEY(line_id,size)
);

-- Source/number provenance, existence of the original published round and its
-- creation audit are checked in the same transaction, never by a supplied label.
CREATE FUNCTION guard_c1_formal_source_evidence() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS (
   SELECT 1 FROM digital_production_sources s
   JOIN digital_development_documents d USING(source_id)
   JOIN digital_development_first_publications p USING(source_id)
   JOIN production_order_roots r ON r.production_order_id=NEW.production_order_id AND r.created_by=s.created_by
   JOIN audit_events a ON a.id=NEW.creation_event_id AND a.entity_id=NEW.production_order_id::text
   WHERE s.source_id=NEW.source_id AND d.status='published' AND d.version=NEW.source_version
     AND s.created_by=NEW.created_by AND s.design_style_no=NEW.design_style_no
     AND s.temporary_style_no IS NOT DISTINCT FROM NEW.temporary_style_no
     AND (s.customer_code IS NULL OR s.customer_code=NEW.customer_code)
     AND a.entity_type='digital_production' AND a.action='digital_order_created'
 ) THEN RAISE EXCEPTION 'formal order requires the original published development and creation event' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER digital_production_order_source_guard BEFORE INSERT ON digital_production_orders
 FOR EACH ROW EXECUTE FUNCTION guard_c1_formal_source_evidence();

-- Make the PO set atomic, even if a future caller inserts directly rather
-- than using the application writer. No line or size can be added later.
CREATE FUNCTION guard_c1_formal_po_set() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE order_id uuid;
BEGIN
 IF TG_TABLE_NAME='digital_production_po_sizes' THEN
   -- All earlier committed lines are already frozen. Recheck the one affected PO.
   IF EXISTS (SELECT 1 FROM digital_production_po_lines l WHERE l.line_id=NEW.line_id AND
     (l.size_count<>(SELECT count(*) FROM digital_production_po_sizes z WHERE z.line_id=l.line_id)
      OR (SELECT coalesce(sum(z.quantity),0) FROM digital_production_po_sizes z WHERE z.line_id=l.line_id)>10000000))
   THEN RAISE EXCEPTION 'formal order must retain the exact size set' USING ERRCODE='23514'; END IF;
   RETURN NULL;
 END IF;
 order_id=NEW.production_order_id;
 IF EXISTS (
    SELECT 1 FROM digital_production_orders o WHERE o.production_order_id=order_id
     AND (o.line_count<>(SELECT count(*) FROM digital_production_po_lines l WHERE l.production_order_id=order_id)
      OR EXISTS(SELECT 1 FROM digital_production_po_lines l WHERE l.production_order_id=order_id AND l.position>o.line_count))
 ) OR (
    TG_TABLE_NAME='digital_production_po_lines' AND EXISTS (
    SELECT 1 FROM digital_production_po_lines l WHERE l.production_order_id=order_id AND
      (l.size_count<>(SELECT count(*) FROM digital_production_po_sizes z WHERE z.line_id=l.line_id)
       OR (SELECT coalesce(sum(z.quantity),0) FROM digital_production_po_sizes z WHERE z.line_id=l.line_id)>10000000))
 ) THEN RAISE EXCEPTION 'formal order must contain the exact PO and size set' USING ERRCODE='23514';
 END IF;
 RETURN NULL;
END $$;

CREATE CONSTRAINT TRIGGER digital_production_order_po_set_guard AFTER INSERT ON digital_production_orders
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION guard_c1_formal_po_set();
CREATE CONSTRAINT TRIGGER digital_production_po_line_set_guard AFTER INSERT ON digital_production_po_lines
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION guard_c1_formal_po_set();
CREATE CONSTRAINT TRIGGER digital_production_po_size_set_guard AFTER INSERT ON digital_production_po_sizes
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION guard_c1_formal_po_set();

CREATE TRIGGER digital_production_order_identity_guard BEFORE UPDATE OR DELETE OR TRUNCATE ON digital_production_orders
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();
CREATE TRIGGER digital_production_po_line_identity_guard BEFORE UPDATE OR DELETE OR TRUNCATE ON digital_production_po_lines
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();
CREATE TRIGGER digital_production_po_size_identity_guard BEFORE UPDATE OR DELETE OR TRUNCATE ON digital_production_po_sizes
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();
REVOKE ALL ON digital_production_orders,digital_production_po_lines,digital_production_po_sizes FROM PUBLIC;
