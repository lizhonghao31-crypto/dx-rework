-- Keep original source quote and todo identities; retain the exact attempted action.
ALTER TABLE digital_development_craft_attempts
 ADD COLUMN problem text CHECK(length(problem) BETWEEN 1 AND 2000);
ALTER TABLE digital_development_craft_quote_revisions
 ADD COLUMN revision_id uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE,
 ADD COLUMN note text NOT NULL DEFAULT '' CHECK(length(note)<=1000),
 ADD COLUMN mode text NOT NULL DEFAULT 'in_house' CHECK(mode IN ('in_house','outsourced')),
 ADD COLUMN applicable_quantity numeric(16,6) CHECK(applicable_quantity>0),
 ADD COLUMN attachment_ids uuid[] NOT NULL DEFAULT '{}' CHECK(cardinality(attachment_ids)<=30),
 ADD CHECK(mode='outsourced' OR supplier_id IS NULL),
 ADD CHECK(submitted_to IS NULL OR mode='in_house' OR supplier_id IS NOT NULL);
ALTER TABLE digital_development_craft_quote_decisions
 ADD COLUMN reason text CHECK(length(reason)<=500);
