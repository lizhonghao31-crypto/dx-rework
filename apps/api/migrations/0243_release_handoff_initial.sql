-- Original Release task policy defaults. Never replace configured versions.
INSERT INTO digital_production_deadline_policies(node_key,version,label,sla_seconds,warning_ratio)
SELECT v.node_key,v.version,v.label,v.sla_seconds,v.warning_ratio FROM (VALUES
 ('development_size_review',1,'最终评语尺寸复核',86400,0.7),
 ('sourcing_preparation',1,'跟单核实并发起外发',NULL,0.8),
 ('factory_production_qc',1,'工厂成衣QC检查',NULL,0.7)
) AS v(node_key,version,label,sla_seconds,warning_ratio)
WHERE NOT EXISTS (SELECT 1 FROM digital_production_deadline_policies p WHERE p.node_key=v.node_key);
