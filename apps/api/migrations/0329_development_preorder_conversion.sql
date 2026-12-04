-- Preserve native preorders and the original technical publication. A conversion
-- adds current procurement evidence to the same source and never writes its clock.
CREATE OR REPLACE FUNCTION guard_workbench_preorder_publication() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM audit_events WHERE id=NEW.event_id AND action='digital_development_preorder_converted') THEN
  IF NOT EXISTS (
   SELECT 1 FROM digital_production_sources s
   JOIN digital_development_source_lifecycle lifecycle USING(source_id)
   JOIN digital_development_effective_documents d USING(source_id)
   LEFT JOIN LATERAL (
    SELECT dr.round_number,dr.document_version,dr.document
    FROM digital_development_effective_rounds dr WHERE dr.source_id=s.source_id
    ORDER BY dr.round_number DESC LIMIT 1
   ) r ON true
   JOIN audit_events a ON a.id=NEW.event_id
   JOIN digital_production_customers c ON c.code=NEW.document#>>'{customerOrderDraft,order,customerCode}'
   WHERE s.source_id=NEW.source_id AND s.design_style_no IS NOT NULL AND NOT lifecycle.is_draft AND d.status='published'
    AND c.enabled AND NEW.document#>>'{customerOrderDraft,order,productGroup}'=ANY(c.product_groups)
    AND (s.customer_code IS NULL OR s.customer_code=c.code)
    AND coalesce(nullif(coalesce(r.document,d.document)#>>'{customerOrderDraft,order,customerCode}',''),c.code)=c.code
    AND coalesce(r.document_version,d.version)=NEW.document_version
    AND coalesce(r.document,d.document)#>>'{customerOrderDraft,withOrder}' IS DISTINCT FROM 'true'
    AND NOT EXISTS(SELECT 1 FROM digital_development_revision_sources standalone WHERE standalone.source_id=s.source_id)
    AND NOT EXISTS(SELECT 1 FROM digital_production_orders o WHERE o.source_id=s.source_id)
    AND NOT EXISTS(SELECT 1 FROM digital_production_resource_lifecycle w WHERE w.resource_kind='source' AND w.resource_id=s.source_id AND w.state<>'active')
    AND a.entity_type='digital_production' AND a.entity_id=NEW.source_id::text
    AND a.after_state->'businessTime'=NEW.business_time AND a.after_state->>'roundNumber'=coalesce(r.round_number,1)::text
    AND a.after_state->>'documentVersion'=NEW.document_version::text AND a.after_state->>'recipientId'=NEW.recipient_id::text
    AND a.xmin::text=(txid_current()%4294967296)::text
    AND NEW.document#>>'{customerOrderDraft,withOrder}'='true'
    AND NEW.document#>>'{customerOrderDraft,stage}'='preorder'
    AND NEW.document#>>'{customerOrderDraft,order,designStyleNo}'=s.design_style_no
    AND coalesce(NEW.document#>>'{customerOrderDraft,order,temporaryStyleNo}','')=coalesce(s.temporary_style_no,'')
    AND NEW.document#>>'{customerOrderDraft,order,primaryMerchandiserId}'=NEW.recipient_id::text
    AND (NEW.document-'materials'-'customerOrderDraft'-'alternateSizeDraft')=(coalesce(r.document,d.document)-'materials'-'customerOrderDraft'-'alternateSizeDraft')
    AND jsonb_typeof(NEW.document->'materials')='array'
    AND coalesce((SELECT jsonb_agg(m ORDER BY pos) FROM jsonb_array_elements(NEW.document->'materials') WITH ORDINALITY AS rows(m,pos)
                  WHERE m->>'category'='辅料'),'[]'::jsonb)
      =coalesce((SELECT jsonb_agg(m ORDER BY pos) FROM jsonb_array_elements(coalesce(r.document,d.document)->'materials') WITH ORDINALITY AS rows(m,pos)
                 WHERE m->>'category'='辅料'),'[]'::jsonb)
  ) OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(NEW.document->'materials') m WHERE m->>'category' IN ('主布','配布'))
    OR EXISTS(SELECT 1 FROM jsonb_array_elements(NEW.document->'materials') m
              GROUP BY m->>'materialId' HAVING m->>'materialId' IS NULL OR count(*)>1)
  THEN
   RAISE EXCEPTION 'preorder conversion needs the same current published source, document and conversion event' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END IF;
 IF NOT EXISTS (
  SELECT 1 FROM digital_production_sources s
  JOIN digital_development_documents d USING(source_id)
  JOIN digital_development_source_lifecycle lifecycle USING(source_id)
  JOIN audit_events a ON a.id=NEW.event_id
  WHERE s.source_id=NEW.source_id AND s.workbench_generated_number AND s.design_style_no IS NOT NULL
   AND lifecycle.is_draft AND d.status='draft' AND d.version=NEW.document_version AND d.document=NEW.document
   AND d.document->'customerOrderDraft'->>'withOrder'='true' AND d.document->'customerOrderDraft'->>'stage'='preorder'
   AND d.document#>>'{customerOrderDraft,order,primaryMerchandiserId}'=NEW.recipient_id::text
   AND a.action='digital_development_preorder_published' AND a.entity_type='digital_production'
   AND a.entity_id=NEW.source_id::text AND a.after_state->'businessTime'=NEW.business_time
   AND a.xmin::text=(txid_current()%4294967296)::text
 ) THEN
  RAISE EXCEPTION 'preorder publication needs its current native document and event' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION guard_workbench_preorder_publication_handover() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE conversion boolean;
BEGIN
 SELECT a.action='digital_development_preorder_converted' INTO conversion FROM audit_events a WHERE a.id=NEW.event_id;
 IF NOT EXISTS (
  SELECT 1 FROM digital_preparation_material_versions h
  WHERE h.resource_kind='source' AND h.resource_id=NEW.source_id AND h.kind='design_handover'
   AND h.scope_ref='whole' AND h.state='ready'
   AND (NOT conversion AND h.version=1 OR conversion AND h.version=(
    SELECT max(current.version) FROM digital_preparation_material_versions current WHERE current.record_id=h.record_id))
   AND (NOT conversion OR h.body->'investmentScopeBasis'->'materialIds' @> (
    SELECT jsonb_agg(m->'materialId') FROM jsonb_array_elements(NEW.document->'materials') m WHERE m->>'category' IN ('主布','配布')
   ))
   AND (NOT conversion OR (SELECT jsonb_agg(m->>'materialId' ORDER BY m->>'materialId') FROM jsonb_array_elements(h.body->'handoverMaterials') m)
      =(SELECT jsonb_agg(m->>'materialId' ORDER BY m->>'materialId') FROM jsonb_array_elements(NEW.document->'materials') m))
   AND h.body->>'sourceDocumentVersion'=NEW.document_version::text AND h.body->>'recipientId'=NEW.recipient_id::text
   AND h.body->'investmentScopeBasis'->>'preorder'='true'
   AND h.xmin::text=(txid_current()%4294967296)::text
 ) THEN
  RAISE EXCEPTION 'preorder publication requires its first native material handover' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END;
$$;
