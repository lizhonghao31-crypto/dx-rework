-- Change packing ownership only. Existing receipts, packing revisions and audit stay intact.
ALTER TABLE business_roles DISABLE TRIGGER business_roles_no_insert;
ALTER TABLE role_capabilities DISABLE TRIGGER role_capabilities_no_insert;
ALTER TABLE role_capabilities DISABLE TRIGGER role_capabilities_no_delete;
ALTER TABLE capability_catalog DISABLE TRIGGER capability_catalog_no_update;

INSERT INTO business_roles(role_code,display_name,description) VALUES
  ('packing_worker','包装人员','从订单回货看板首次录入装箱数量');
DELETE FROM role_capabilities
WHERE capability='receiving:packing_manage' AND role_code IN ('warehouse_receiver','warehouse_supervisor');
INSERT INTO role_capabilities(role_code,capability) VALUES
  ('tail_supervisor','receiving:packing_manage'),('packing_worker','receiving:packing_manage');
UPDATE capability_catalog
SET description='尾部主管或包装人员首次录入装箱数量；已录数量仅 Root 更正'
WHERE capability='receiving:packing_manage';

ALTER TABLE capability_catalog ENABLE TRIGGER capability_catalog_no_update;
ALTER TABLE role_capabilities ENABLE TRIGGER role_capabilities_no_delete;
ALTER TABLE role_capabilities ENABLE TRIGGER role_capabilities_no_insert;
ALTER TABLE business_roles ENABLE TRIGGER business_roles_no_insert;

CREATE OR REPLACE FUNCTION receiving_authorized_board_operator(actor_id uuid,requested_capability text)
RETURNS text[] LANGUAGE plpgsql STABLE AS $$
DECLARE actual_roles text[]; allowed_roles text[];
BEGIN
  actual_roles:=access_authorized_actor_roles(actor_id,requested_capability);
  IF 'root_superuser'=ANY(actual_roles) THEN RETURN actual_roles; END IF;
  allowed_roles:=CASE requested_capability
    WHEN 'receiving:resolve_difference' THEN ARRAY['order_merchandiser']
    WHEN 'receiving:packing_manage' THEN ARRAY['tail_supervisor','packing_worker']
    ELSE NULL END;
  IF allowed_roles IS NULL OR NOT actual_roles && allowed_roles THEN
    RAISE EXCEPTION 'receiving board operation forbidden' USING ERRCODE='42501';
  END IF;
  RETURN actual_roles;
END $$;
