-- The old terminal decisions remain immutable. A new finance approval alone
-- must never appear in the decision table consumed by purchasing or sourcing.
CREATE TABLE digital_cost_finance_approvals (
 review_id uuid PRIMARY KEY REFERENCES digital_cost_reviews(review_id),
 approved_by uuid NOT NULL REFERENCES app_users(id),
 approved_at timestamptz NOT NULL
);
CREATE TRIGGER digital_cost_finance_approvals_immutable BEFORE UPDATE OR DELETE ON digital_cost_finance_approvals
 FOR EACH ROW EXECUTE FUNCTION guard_production_order_root_immutable();
