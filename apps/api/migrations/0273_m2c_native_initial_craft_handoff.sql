-- Reuse canonical first-round tasks and facts. No historical data or routes are rewritten.
ALTER TABLE digital_production_task_access DROP CONSTRAINT digital_production_task_access_check,
 ADD CONSTRAINT digital_production_task_access_check CHECK(
  (task_kind IN ('development_materials','development_craft_clerk_receipt') AND required_role='development_clerk') OR
  (task_kind IN ('development_pattern','development_cutting','development_size_review','development_sewing','bulk_pattern','development_patch',
    'development_printing','development_embroidery') AND required_role='pattern_room_worker') OR
  (task_kind IN ('development_tail_check','development_patch_tail_check') AND required_role='pattern_room_tail_inspector') OR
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
  '工艺完成','工艺转交文员','工艺文员实收','工艺接收前退回','定位图确认','发工艺'));
