-- Extend an existing business role only. No employee assignments or receipt rewrites.
ALTER TABLE role_capabilities DISABLE TRIGGER role_capabilities_no_insert;
INSERT INTO role_capabilities(role_code, capability)
VALUES ('tail_supervisor', 'receiving:create')
ON CONFLICT DO NOTHING;
ALTER TABLE role_capabilities ENABLE TRIGGER role_capabilities_no_insert;
