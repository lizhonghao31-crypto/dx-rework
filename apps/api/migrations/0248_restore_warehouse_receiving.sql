-- Undo only the direct order receipt grant. Preserve assignments, packing and receipt history.
ALTER TABLE role_capabilities DISABLE TRIGGER role_capabilities_no_delete;
DELETE FROM role_capabilities
WHERE role_code = 'tail_supervisor' AND capability = 'receiving:create';
ALTER TABLE role_capabilities ENABLE TRIGGER role_capabilities_no_delete;
