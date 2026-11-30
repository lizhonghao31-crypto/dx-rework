-- Existing independent/board documents retain their pre-change route.
ALTER TABLE digital_development_revision_sources ADD COLUMN board_only boolean NOT NULL DEFAULT false;
ALTER TABLE digital_development_rounds ADD COLUMN board_only boolean NOT NULL DEFAULT false;

-- Only a replacement for an unfinished original operation resumes its route.
ALTER TABLE digital_development_craft_reworks ADD COLUMN continuation_review_task_id uuid
 REFERENCES digital_production_tasks(task_id);
CREATE FUNCTION guard_craft_rework_continuation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.continuation_review_task_id IS DISTINCT FROM OLD.continuation_review_task_id THEN
  RAISE EXCEPTION 'original craft continuation cannot be replaced' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER preserve_craft_rework_continuation BEFORE UPDATE OF continuation_review_task_id
 ON digital_development_craft_reworks FOR EACH ROW EXECUTE FUNCTION guard_craft_rework_continuation();

-- Reuse the original task and immutable execution facts, not a second inbox.
INSERT INTO digital_production_deadline_policies(node_key,version,label,sla_seconds,warning_ratio)
 VALUES ('development_craft_clerk_receipt',1,'文员实收工艺样板',NULL,0.8);
ALTER TABLE digital_development_route_facts DROP CONSTRAINT digital_development_route_facts_kind_check,
 ADD CONSTRAINT digital_development_route_facts_kind_check CHECK(kind IN
 ('发工艺','工艺完成','工艺确认','转交车板','车板完成','洗前检查','洗水送出','洗水完成','尾查通过','尾查退回','最终设计确认','寄出','客户样板确认','定位图确认','补做完成',
  '工艺转交文员','工艺文员实收','工艺接收前退回'));

ALTER TABLE digital_development_route_facts ADD CONSTRAINT development_craft_handover_exact_refs CHECK(
  CASE WHEN kind='工艺转交文员' THEN task_id IS NOT NULL AND payload ?& ARRAY['stepId','sampleFactId','reviewTaskId']
       WHEN kind IN ('工艺文员实收','工艺接收前退回') THEN task_id IS NOT NULL AND payload ?& ARRAY['stepId','sampleFactId','handoverFactId']
       ELSE true END);
CREATE UNIQUE INDEX development_craft_one_sample_handoff ON digital_development_route_facts(source_id,(payload->>'sampleFactId'))
 WHERE kind='工艺转交文员';
CREATE UNIQUE INDEX development_craft_one_handoff_outcome ON digital_development_route_facts(source_id,(payload->>'handoverFactId'))
 WHERE kind IN ('工艺文员实收','工艺接收前退回');
