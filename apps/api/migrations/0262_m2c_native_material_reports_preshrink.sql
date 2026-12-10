-- Extend the existing technical work and preparation facts. No receiving,
-- accessory, outsourced cutting, historical correction or identity writes.
ALTER TABLE digital_development_upload_purposes
 DROP CONSTRAINT digital_development_upload_purposes_purpose_check,
 ADD COLUMN report_order_id uuid,
 ADD COLUMN report_instruction_version int,
 ADD COLUMN report_source_version int,
 ADD COLUMN report_source_round int,
 ADD COLUMN report_material_id uuid,
 ADD FOREIGN KEY(report_order_id,report_instruction_version) REFERENCES digital_instruction_versions(production_order_id,version),
 ADD FOREIGN KEY(report_order_id,source_id) REFERENCES digital_production_orders(production_order_id,source_id),
 ADD CONSTRAINT digital_development_upload_purposes_purpose_check CHECK(
  (purpose='面料报告' AND report_order_id IS NOT NULL AND report_instruction_version>0 AND report_instruction_version IS NOT NULL
   AND report_source_version>0 AND report_source_version IS NOT NULL AND report_source_round>0 AND report_source_round IS NOT NULL
   AND report_material_id IS NOT NULL) OR (purpose IN ('纸样成果','车板成果','尾查照片') AND report_order_id IS NULL
   AND report_instruction_version IS NULL AND report_source_version IS NULL AND report_source_round IS NULL AND report_material_id IS NULL));

ALTER TABLE digital_development_technical_material_decisions
 ADD COLUMN production_order_id uuid,
 ADD COLUMN instruction_version int,
 ADD COLUMN source_version int,
 ADD COLUMN preshrink_method text CHECK(preshrink_method IN ('专业针织预缩','常规梭织预缩','其它经技术确认')),
 ADD FOREIGN KEY(production_order_id,instruction_version) REFERENCES digital_instruction_versions(production_order_id,version),
 ADD FOREIGN KEY(production_order_id,source_id) REFERENCES digital_production_orders(production_order_id,source_id),
 ADD CHECK ((production_order_id IS NULL AND instruction_version IS NULL AND source_version IS NULL)
  OR (production_order_id IS NOT NULL AND instruction_version>0 AND instruction_version IS NOT NULL AND source_version>0 AND source_version IS NOT NULL));

ALTER TABLE digital_production_task_access
 DROP CONSTRAINT digital_production_task_access_order_scope,
 DROP CONSTRAINT digital_production_task_access_check,
 ADD CONSTRAINT digital_production_task_access_order_scope CHECK(
  (production_order_id IS NOT NULL)=(task_kind IN ('bulk_pattern','bulk_cutting','warehouse_preshrink'))),
 ADD CONSTRAINT digital_production_task_access_check CHECK(
   (task_kind='development_materials' AND required_role='development_clerk') OR
   (task_kind IN ('development_pattern','development_cutting','development_size_review','development_sewing','bulk_pattern') AND required_role='pattern_room_worker') OR
   (task_kind='development_tail_check' AND required_role='pattern_room_tail_inspector') OR
   (task_kind='development_confirmation' AND required_role='sample_designer') OR
   (task_kind='bulk_cutting' AND required_role='cutting_worker') OR
   (task_kind='warehouse_preshrink' AND required_role='warehouse_receiver'));
ALTER TABLE digital_production_tasks DROP CONSTRAINT digital_production_tasks_route_version_check,
 ADD CONSTRAINT digital_production_tasks_route_version_check CHECK(
   route_version=1 OR (node_key IN ('bulk_pattern','bulk_cutting','warehouse_preshrink') AND route_version>0 AND route_version IS NOT NULL));
ALTER TABLE digital_bulk_preparation_facts DROP CONSTRAINT digital_bulk_preparation_facts_kind_check,
 ADD CONSTRAINT digital_bulk_preparation_facts_kind_check CHECK(kind IN ('纸样派交','纸样完成','唛架完成','无需预缩','预缩完成','裁床派发'));
