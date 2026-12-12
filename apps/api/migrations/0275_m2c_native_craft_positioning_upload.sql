-- Resume the original design positioning task without rewriting the published sheet.
ALTER TABLE digital_development_upload_purposes DROP CONSTRAINT digital_development_upload_purposes_purpose_check,
 ADD CONSTRAINT digital_development_upload_purposes_purpose_check CHECK(
  (purpose='面料报告' AND report_order_id IS NOT NULL AND report_instruction_version>0
   AND report_instruction_version IS NOT NULL AND report_source_version>0 AND report_source_version IS NOT NULL
   AND report_source_round>0 AND report_source_round IS NOT NULL AND report_material_id IS NOT NULL)
  OR ((purpose IN ('纸样成果','车板成果','尾查照片','补做成果','工艺回样照片') OR (purpose='定位图' AND task_id IS NOT NULL))
   AND report_order_id IS NULL AND report_instruction_version IS NULL AND report_source_version IS NULL
   AND report_source_round IS NULL AND report_material_id IS NULL));
