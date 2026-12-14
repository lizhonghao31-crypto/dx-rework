-- Release recovery: definitions only. No role assignment or update to existing standards.
-- The migration runner owns the transaction. Keep both catalogues locked until guards are restored.
LOCK TABLE business_roles,role_capabilities IN ACCESS EXCLUSIVE MODE;
DO $definitions$
DECLARE added text[];
BEGIN
 IF (SELECT count(*) FROM pg_trigger WHERE tgenabled='O' AND
      ((tgrelid='business_roles'::regclass AND tgname='business_roles_no_insert')
       OR (tgrelid='role_capabilities'::regclass AND tgname='role_capabilities_no_insert'))) <> 2 THEN
   RAISE EXCEPTION 'Expected active role catalogue guards';
 END IF;
 ALTER TABLE business_roles DISABLE TRIGGER business_roles_no_insert;
 ALTER TABLE role_capabilities DISABLE TRIGGER role_capabilities_no_insert;
 WITH inserted AS (
   INSERT INTO business_roles(role_code,display_name,description)
   SELECT v.* FROM (VALUES
 ('development_clerk','开发文员','数字生产核配、日常任务改派、交接及洗水登记；不授予预算、工资或大货QC权限'),
 ('pattern_room_tail_inspector','板房尾查','指定样板尾查任务；不授予大货QC或旧返工整查权限')
   ) v(code,label,description)
   WHERE NOT EXISTS (SELECT FROM business_roles WHERE role_code=v.code)
   RETURNING role_code
 ) SELECT array_agg(role_code) INTO added FROM inserted;
 INSERT INTO role_capabilities(role_code,capability)
 SELECT v.* FROM (VALUES
 ('development_clerk','todo:view'),('development_clerk','tools:user'),
 ('pattern_room_tail_inspector','todo:view'),('pattern_room_tail_inspector','tools:user')
 ) v(code,capability) WHERE v.code=ANY(added);
 ALTER TABLE role_capabilities ENABLE TRIGGER role_capabilities_no_insert;
 ALTER TABLE business_roles ENABLE TRIGGER business_roles_no_insert;
END $definitions$;

-- 0268. Preserve any installed version.
INSERT INTO digital_development_cycle_standards(version,values_json,reason)
SELECT 1,'{"normalDays":7,"urgentDays":5,"sizeReviewHours":24,"externalWashDays":3}','2026-10-31 approved development defaults; new sources only'
WHERE NOT EXISTS (SELECT FROM digital_development_cycle_standards);

-- Preserve Release policies used by task activation without a global parameter
-- or a frozen plan. 0223 and 0248 supply both the original and revised labels.
-- A pre-existing key (any version) excludes the entire history for that key.
INSERT INTO digital_production_deadline_policies(node_key,version,label,sla_seconds,warning_ratio)
SELECT v.node_key,v.version,v.label,v.seconds::numeric,v.ratio
FROM (VALUES
 ('development_material_supply',1,'开发缺料补齐',NULL,0.8),
 ('development_material_supply',2,'开发资料补正 / 补料',NULL,0.8),
 ('development_material_recheck',1,'开发缺项复核',NULL,0.8),
 ('development_material_recheck',2,'开发资料与材料复核',NULL,0.8),
 ('bulk_cutting_external',1,'外厂整款开裁',NULL,0.8),
 ('process_logistics',1,'工艺中转',NULL,0.8),
 ('development_patch',1,'原轮次局部补做',NULL,0.7),
 ('development_patch_tail_check',1,'补做尾查',1800,0.7),
 ('development_patch_confirmation',1,'补做设计确认',NULL,0.7),
 ('bulk_ship_sample',1,'大货船样寄出',NULL,0.8),
 ('development_positioning',1,'设计定位图',NULL,0.7),
 ('development_craft_clerk_receipt',1,'文员实收工艺样板',NULL,0.8),
 ('development_confirmation',1,'设计确认',NULL,0.8)
) v(node_key,version,label,seconds,ratio)
WHERE NOT EXISTS (SELECT FROM digital_production_deadline_policies p WHERE p.node_key=v.node_key);
