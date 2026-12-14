-- Original Release 0249 and 0271 permissions only. No user assignments or material imports.
LOCK TABLE capability_catalog, role_capabilities IN ACCESS EXCLUSIVE MODE;
DO $catalog$
DECLARE
  caps text[] := ARRAY['auxiliary_catalog:read','auxiliary_catalog:write'];
  assignees text[] := ARRAY['order_merchandiser','sample_designer','production_management','owner_group'];
BEGIN
 IF (SELECT count(*) FROM pg_trigger WHERE tgenabled='O' AND
   ((tgrelid='capability_catalog'::regclass AND tgname='capability_catalog_no_insert')
    OR (tgrelid='role_capabilities'::regclass AND tgname='role_capabilities_no_insert'))) <> 2 THEN
  RAISE EXCEPTION 'Expected active catalogue guards';
 END IF;
 -- 0271 is independent of the auxiliary catalogue. Verify it even when
 -- the 0249 entries are already present. Never widen a conflicting grant.
 IF EXISTS (SELECT FROM capability_catalog WHERE capability='qc-production-progress') THEN
  IF NOT EXISTS (SELECT FROM capability_catalog WHERE capability='qc-production-progress'
    AND display_name='QC生产进度记录' AND description='在当前QC任务和工厂PO范围内记录现场进度、适用新增成品量及照片')
   OR NOT EXISTS (SELECT FROM role_capabilities WHERE role_code='quality_control' AND capability='qc-production-progress')
   OR EXISTS (SELECT FROM role_capabilities WHERE role_code<>'quality_control' AND capability='qc-production-progress') THEN
   RAISE EXCEPTION 'Existing QC progress access differs: review required';
  END IF;
 ELSE
  ALTER TABLE capability_catalog DISABLE TRIGGER capability_catalog_no_insert;
  ALTER TABLE role_capabilities DISABLE TRIGGER role_capabilities_no_insert;
  INSERT INTO capability_catalog(capability,display_name,description)
   VALUES('qc-production-progress','QC生产进度记录','在当前QC任务和工厂PO范围内记录现场进度、适用新增成品量及照片');
  INSERT INTO role_capabilities(role_code,capability) VALUES('quality_control','qc-production-progress');
  ALTER TABLE role_capabilities ENABLE TRIGGER role_capabilities_no_insert;
  ALTER TABLE capability_catalog ENABLE TRIGGER capability_catalog_no_insert;
 END IF;
 IF EXISTS (SELECT FROM capability_catalog WHERE capability=ANY(caps)) THEN
  IF (SELECT count(*) FROM capability_catalog WHERE (capability,display_name,description) IN
    (('auxiliary_catalog:read','共享辅料目录查看','读取共享辅料目录'),
     ('auxiliary_catalog:write','共享辅料目录维护','新增、改名、合并重复辅料及停用'))) <> 2
   OR (SELECT count(*) FROM role_capabilities WHERE capability=ANY(caps) AND role_code=ANY(assignees)) <> 8
   OR EXISTS (SELECT FROM role_capabilities WHERE capability=ANY(caps) AND NOT role_code=ANY(assignees)) THEN
    RAISE EXCEPTION 'Existing auxiliary access differs: review required';
  END IF;
  RETURN;
 END IF;
 ALTER TABLE capability_catalog DISABLE TRIGGER capability_catalog_no_insert;
 ALTER TABLE role_capabilities DISABLE TRIGGER role_capabilities_no_insert;
 INSERT INTO capability_catalog(capability,display_name,description) VALUES
  ('auxiliary_catalog:read','共享辅料目录查看','读取共享辅料目录'),('auxiliary_catalog:write','共享辅料目录维护','新增、改名、合并重复辅料及停用');
 INSERT INTO role_capabilities(role_code,capability)
  SELECT r,c FROM unnest(ARRAY['order_merchandiser','sample_designer','production_management','owner_group']) r
  CROSS JOIN unnest(ARRAY['auxiliary_catalog:read','auxiliary_catalog:write']) c;
 ALTER TABLE role_capabilities ENABLE TRIGGER role_capabilities_no_insert;
 ALTER TABLE capability_catalog ENABLE TRIGGER capability_catalog_no_insert;
END $catalog$;
