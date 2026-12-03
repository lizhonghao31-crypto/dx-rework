-- Existing reservations keep their original identity and numbering policy.
ALTER TABLE digital_production_sources
 ADD COLUMN workbench_numbering_deferred boolean NOT NULL DEFAULT false,
 ADD CONSTRAINT digital_deferred_numbering_requires_workbench_draft
   CHECK (NOT workbench_numbering_deferred OR (workbench_generated_number AND draft_reserved IS TRUE));

CREATE OR REPLACE FUNCTION guard_digital_source_number_binding() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='UPDATE' AND OLD.workbench_generated_number AND OLD.draft_reserved IS TRUE
    AND OLD.design_style_no IS NULL AND NEW.design_style_no IS NOT NULL
    AND EXISTS (SELECT 1 FROM digital_design_code_registry r
      WHERE r.source_id=OLD.source_id AND r.code=NEW.design_style_no AND r.workbench_generated_number)
    AND EXISTS (SELECT 1 FROM digital_order_number_claims c
      WHERE c.source_id=OLD.source_id AND c.code_key=translate(NEW.design_style_no,'ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz')) THEN
   IF NOT OLD.workbench_numbering_deferred
      AND (to_jsonb(OLD)-'design_style_no')=(to_jsonb(NEW)-'design_style_no') THEN
     RETURN NEW;
   END IF;
   IF OLD.workbench_numbering_deferred AND OLD.customer_code IS NULL
      AND (to_jsonb(OLD)-ARRAY['design_style_no','customer_code'])=(to_jsonb(NEW)-ARRAY['design_style_no','customer_code'])
      AND EXISTS (SELECT 1 FROM digital_design_code_registry r
        WHERE r.source_id=OLD.source_id AND r.code=NEW.design_style_no AND r.created_by=OLD.created_by)
      AND EXISTS (SELECT 1 FROM digital_development_source_lifecycle l WHERE l.source_id=OLD.source_id AND l.is_draft)
      AND EXISTS (SELECT 1 FROM digital_development_documents d WHERE d.source_id=OLD.source_id AND d.status='draft'
        AND nullif(d.document#>>'{customerOrderDraft,order,customerCode}','') IS NOT DISTINCT FROM NEW.customer_code
        AND d.document#>>'{customerOrderDraft,order,designStyleNo}'='') THEN
     RETURN NEW;
   END IF;
 END IF;
 RAISE EXCEPTION 'production identity is immutable' USING ERRCODE='55000';
END;
$$;

CREATE FUNCTION require_deferred_number_first_publication() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.workbench_numbering_deferred AND OLD.design_style_no IS NULL AND NEW.design_style_no IS NOT NULL
   AND NOT EXISTS (
     SELECT 1 FROM digital_development_documents d
       LEFT JOIN digital_development_first_publications p USING (source_id)
       LEFT JOIN digital_development_preorder_publications pre USING (source_id)
     WHERE d.source_id=NEW.source_id AND
       ((p.source_id IS NOT NULL AND d.status='published') OR (pre.source_id IS NOT NULL AND d.version=pre.document_version))
       AND d.document#>>'{customerOrderDraft,order,designStyleNo}'=NEW.design_style_no
       AND nullif(d.document#>>'{customerOrderDraft,order,customerCode}','') IS NOT DISTINCT FROM NEW.customer_code
   ) THEN
   RAISE EXCEPTION 'deferred numbering must commit with its first native publication' USING ERRCODE='23514';
 END IF;
 RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER digital_deferred_number_first_publication
 AFTER UPDATE ON digital_production_sources DEFERRABLE INITIALLY DEFERRED
 FOR EACH ROW EXECUTE FUNCTION require_deferred_number_first_publication();

DO $$ BEGIN
 IF to_regrole('dx_rework_acceptance_app') IS NOT NULL THEN
  GRANT UPDATE(customer_code) ON digital_production_sources TO dx_rework_acceptance_app;
 END IF;
END $$;
