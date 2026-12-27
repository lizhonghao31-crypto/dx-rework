-- 0255 froze the commercial documents. Retire the former writers and their
-- auxiliary tables in a single maintenance transaction, never by CASCADE.
LOCK TABLE attachments, digital_budget_documents, digital_budget_versions,
 digital_budget_quote_conversions, digital_budget_preparations,
 digital_budget_attachment_bindings, digital_budget_image_copies,
 digital_cost_history IN ACCESS EXCLUSIVE MODE;

-- Compare the complete typed source row (including timestamps in the original
-- zone, tax, washing supplements and unrounded totals), not a recalculation.
DO $verify$
BEGIN
 IF EXISTS (
  SELECT FROM digital_budget_versions v
  LEFT JOIN digital_cost_history h USING(production_order_id, version)
  WHERE h.published_at IS DISTINCT FROM v.published_at
     OR h.document IS DISTINCT FROM v.document
     OR jsonb_populate_record(NULL::digital_budget_versions,h.original) IS DISTINCT FROM v
 ) THEN
  RAISE EXCEPTION 'cost history: missing or changed publication';
 END IF;
 IF EXISTS (
  SELECT FROM digital_budget_documents d
  LEFT JOIN digital_cost_history h USING(production_order_id, version)
  WHERE h.document IS DISTINCT FROM d.document OR
    CASE WHEN d.status='draft' THEN h.published_at IS NOT NULL OR
      jsonb_populate_record(NULL::digital_budget_documents,h.original) IS DISTINCT FROM d
    ELSE NOT EXISTS (
      SELECT FROM digital_budget_versions v WHERE v.production_order_id=d.production_order_id
        AND v.version=d.version AND v.quote_id IS NOT DISTINCT FROM d.quote_id
        AND v.quote_version IS NOT DISTINCT FROM d.quote_version)
    END
 ) THEN
  RAISE EXCEPTION 'cost history: unaccounted document';
 END IF;
 IF EXISTS (
  SELECT FROM digital_budget_preparations p WHERE p.task_id IS NOT NULL AND NOT EXISTS (
   SELECT FROM digital_production_task_access t WHERE t.task_id=p.task_id
     AND t.production_order_id=p.production_order_id AND t.task_kind='sourcing_preparation')
 ) THEN
  RAISE EXCEPTION 'cost history: unresolved preparation task';
 END IF;
 -- New decisions have their own review id. Their revision numbers can overlap
 -- legacy publication numbers and must never be used as historical keys.
 IF EXISTS (
  SELECT FROM sourcing_ie_quotes q WHERE q.adopted_budget_order_id IS NOT NULL
   AND q.adopted_cost_review_id IS NULL AND NOT EXISTS (
    SELECT FROM digital_cost_history h WHERE h.production_order_id=q.adopted_budget_order_id
     AND h.version=q.adopted_budget_version AND h.published_at IS NOT NULL)
 ) THEN
  RAISE EXCEPTION 'cost history: missing adopted IE publication';
 END IF;
END
$verify$;

-- Only evidence absent from the archived document. Keep independent conversion
-- and attachment rows even if there is no surviving document header.
CREATE TABLE digital_cost_history_sources (
 production_order_id uuid NOT NULL REFERENCES digital_production_orders(production_order_id),
 kind text NOT NULL CHECK (kind IN ('header','conversion','preparation','attachment','copy')),
 source_key text NOT NULL,
 original jsonb NOT NULL,
 source_attachment_id uuid REFERENCES attachments(attachment_id),
 PRIMARY KEY (production_order_id, kind, source_key)
);
CREATE INDEX cost_history_source_attachment ON digital_cost_history_sources(source_attachment_id)
 WHERE source_attachment_id IS NOT NULL;

INSERT INTO digital_cost_history_sources
 SELECT production_order_id, 'header', version::text, to_jsonb(d)-'document', NULL::uuid
  FROM digital_budget_documents d WHERE status='published'
 UNION ALL
 SELECT production_order_id, 'conversion', quote_id::text||'/'||quote_version, to_jsonb(c), NULL
  FROM digital_budget_quote_conversions c
 UNION ALL
 SELECT production_order_id, 'preparation', budget_version::text, to_jsonb(p), NULL
  FROM digital_budget_preparations p
 UNION ALL
 SELECT production_order_id, 'attachment', attachment_id::text, to_jsonb(a), attachment_id
  FROM digital_budget_attachment_bindings a
 UNION ALL
 SELECT production_order_id, 'copy', attachment_id::text, to_jsonb(i), source_attachment_id
  FROM digital_budget_image_copies i;

DO $coverage$
BEGIN
 IF (SELECT count(*) FROM digital_cost_history_sources) <>
  (SELECT count(*) FROM digital_budget_documents WHERE status='published') +
  (SELECT count(*) FROM digital_budget_quote_conversions) +
  (SELECT count(*) FROM digital_budget_preparations) +
  (SELECT count(*) FROM digital_budget_attachment_bindings) +
  (SELECT count(*) FROM digital_budget_image_copies) THEN
  RAISE EXCEPTION 'cost history: incomplete source transfer';
 END IF;
END
$coverage$;
CREATE TRIGGER cost_history_sources_immutable BEFORE INSERT OR UPDATE OR DELETE ON digital_cost_history_sources
 FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();

-- The journey dispatcher executes its argument dynamically, outside pg_depend.
-- Retain the four unrelated routes and resolve old images by their binding,
-- never by the latest order or a name. Copies do not grant download rights.
DROP TRIGGER journey_fact_dirty ON attachments;
CREATE TRIGGER journey_fact_dirty BEFORE UPDATE OF status OR DELETE ON attachments
 FOR EACH ROW EXECUTE FUNCTION digital_journey_register_change(
 'SELECT ''source''::text kind,b.source_id id FROM digital_development_attachment_bindings b WHERE b.attachment_id=($1->>''attachment_id'')::uuid
 UNION SELECT ''source'',b.source_id FROM digital_development_inherited_files b WHERE b.attachment_id=($1->>''attachment_id'')::uuid
 UNION SELECT ''order'',b.production_order_id FROM digital_instruction_attachment_bindings b WHERE b.attachment_id=($1->>''attachment_id'')::uuid
 UNION SELECT ''order'',b.production_order_id FROM digital_cost_history_sources b WHERE b.kind=''attachment'' AND b.source_attachment_id=($1->>''attachment_id'')::uuid
 UNION SELECT b.resource_kind,b.resource_id FROM digital_preparation_material_versions b WHERE (b.body->''evidenceIds'') ? ($1->>''attachment_id'')');

DROP TABLE digital_budget_preparations, digital_budget_image_copies, digital_budget_attachment_bindings;
DROP TABLE digital_budget_documents, digital_budget_versions;
DROP FUNCTION guard_customer_quotation_budget_publication();
DROP TABLE digital_budget_quote_conversions;
