-- Original Release task policy defaults. Never replace configured versions.
INSERT INTO digital_production_deadline_policies(node_key,version,label,sla_seconds,warning_ratio)
SELECT v.node_key,v.version,v.label,v.sla_seconds,v.warning_ratio FROM (VALUES
 -- Numbered preorders can dispatch work before the first SLA publication.
 -- Preserve their original Release 0220 / 0224 / 0255 task metadata only.
 ('development_materials',1,'开发核配委派',14400,0.8),
 ('development_pattern',1,'开发纸样',172800,0.8),
 ('development_cutting',1,'开发裁板',14400,0.8),
 ('development_printing',1,'开发印花',345600,0.8),
 ('development_embroidery',1,'开发绣花',345600,0.8),
 ('development_washing',1,'开发洗水',86400,0.8),
 ('development_sewing',1,'开发车板',86400,0.8),
 ('development_tail_check',1,'板房尾查',14400,0.8),
 ('development_shipping',1,'开发寄样',NULL,0.8),
 ('development_washing_dispatch',1,'文员送洗登记',NULL,0.8),
 ('development_craft_dispatch',1,'设计师发工艺',NULL,0.8),
 ('development_craft_confirmation',1,'设计师工艺确认',NULL,0.8),
 ('development_pre_wash_check',1,'洗前尺寸检查',1800,0.7),
 ('development_external_pattern',1,'外部纸样跟进',172800,0.7),
 ('development_size_review',1,'最终评语尺寸复核',86400,0.7),
 ('sourcing_preparation',1,'跟单核实并发起外发',NULL,0.8),
 ('factory_production_qc',1,'工厂成衣QC检查',NULL,0.7)
) AS v(node_key,version,label,sla_seconds,warning_ratio)
WHERE NOT EXISTS (SELECT 1 FROM digital_production_deadline_policies p WHERE p.node_key=v.node_key);
