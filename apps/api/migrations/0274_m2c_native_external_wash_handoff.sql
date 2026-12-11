-- Original first-round external wash, with independent price ownership.
ALTER TABLE digital_production_task_access DROP CONSTRAINT digital_production_task_access_check,
 ADD CONSTRAINT digital_production_task_access_check CHECK(
  (task_kind IN ('development_materials','development_craft_clerk_receipt','development_washing_dispatch','development_washing') AND required_role='development_clerk') OR
  (task_kind IN ('development_pattern','development_cutting','development_size_review','development_sewing','bulk_pattern','development_patch',
    'development_printing','development_embroidery') AND required_role='pattern_room_worker') OR
  (task_kind IN ('development_tail_check','development_patch_tail_check','development_pre_wash_check') AND required_role='pattern_room_tail_inspector') OR
  (task_kind IN ('development_confirmation','development_craft_confirmation','development_positioning','development_craft_dispatch') AND required_role='sample_designer') OR
  (task_kind='bulk_cutting' AND required_role='cutting_worker') OR
  (task_kind='warehouse_preshrink' AND required_role='warehouse_receiver'));
ALTER TABLE digital_production_tasks DROP CONSTRAINT digital_production_tasks_route_version_check,
 ADD CONSTRAINT digital_production_tasks_route_version_check CHECK(
  route_version=1 OR (node_key IN ('bulk_pattern','bulk_cutting','warehouse_preshrink') AND route_version>0 AND route_version IS NOT NULL)
  OR (node_key IN ('development_pattern','development_cutting','development_sewing','development_tail_check','development_confirmation',
      'development_patch','development_patch_tail_check','development_printing','development_embroidery','development_craft_confirmation',
      'development_craft_clerk_receipt') AND route_version>1));
ALTER TABLE digital_development_route_facts DROP CONSTRAINT digital_development_route_facts_kind_check,
 ADD CONSTRAINT digital_development_route_facts_kind_check CHECK(kind IN ('车板完成','尾查通过','最终设计确认','尾查退回','补做完成',
  '工艺完成','工艺转交文员','工艺文员实收','工艺接收前退回','定位图确认','发工艺','洗前检查','洗水送出','洗水完成'));

-- An external wash quote is commercial, not a physical craft attempt. Retain
-- any older inert references with no quotation; new revisions must use the
-- exact source quotation and assigned wash price author.
ALTER TABLE digital_development_craft_steps DROP CONSTRAINT digital_development_craft_steps_check1,
 ADD CONSTRAINT digital_development_craft_steps_noncash_quote_check CHECK(kind='external_wash' OR quote_id IS NOT NULL);
ALTER TABLE digital_development_craft_quote_revisions ALTER COLUMN attempt_id DROP NOT NULL;
CREATE FUNCTION guard_native_wash_quote_revision() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE wash boolean;
BEGIN
 SELECT kind='external_wash' INTO wash FROM digital_development_craft_steps WHERE step_id=NEW.step_id;
 IF NEW.attempt_id IS NULL THEN
   IF NOT coalesce(wash,false) OR NOT EXISTS(
     SELECT 1 FROM digital_development_craft_steps s
     JOIN digital_quotation_documents q ON q.quote_id=s.quote_id AND q.source_id=s.source_id AND q.production_order_id IS NULL
     JOIN digital_development_documents d ON d.source_id=s.source_id AND d.version=s.document_version AND d.status='published'
     WHERE s.step_id=NEW.step_id AND s.round_number=1 AND d.document->>'washing'='外洗'
       AND q.assembly->'rows'->(s.quote_row_id::text)->>'sourceRef'='craft:外洗'
       AND EXISTS(SELECT 1 FROM jsonb_array_elements(q.assignments) x
        WHERE x->>'rowId'=s.quote_row_id::text AND x->>'priceRole'='embroidery_washing_merchandiser'
         AND x->>'priceAssigneeId'=NEW.quoted_by::text)
   ) THEN RAISE EXCEPTION 'wash quote must reference its original assigned commercial row' USING ERRCODE='23514'; END IF;
 ELSIF wash THEN
   RAISE EXCEPTION 'wash quote cannot attach to a physical craft attempt' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER native_wash_quote_revision_identity BEFORE INSERT ON digital_development_craft_quote_revisions
 FOR EACH ROW EXECUTE FUNCTION guard_native_wash_quote_revision();
CREATE UNIQUE INDEX digital_development_wash_fact_once
 ON digital_development_route_facts(task_id,kind) WHERE kind IN ('洗前检查','洗水送出','洗水完成');
