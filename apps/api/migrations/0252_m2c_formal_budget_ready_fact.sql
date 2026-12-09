-- Preserve the native handover key without scheduling an external order.
-- C1 consumes only this exact published version. It owns any later sourcing
-- operations and uses the original preparation task from the same order.
CREATE TABLE digital_budget_preparations (
 production_order_id uuid PRIMARY KEY REFERENCES digital_commercial_order_rules(production_order_id),
 budget_version integer NOT NULL,
 task_id uuid UNIQUE REFERENCES digital_production_tasks(task_id),
 FOREIGN KEY(production_order_id,budget_version) REFERENCES digital_budget_versions(production_order_id,version)
);
REVOKE ALL ON digital_budget_preparations FROM PUBLIC;
