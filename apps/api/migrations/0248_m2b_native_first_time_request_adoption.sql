-- Same source-only first-development request; preserve all pending/returned rows.
ALTER TABLE digital_order_time_requests DROP CONSTRAINT digital_order_time_requests_state_check,
 ADD CONSTRAINT digital_order_time_requests_state_check CHECK(state IN ('needs_designer','pending','returned','withdrawn','applied')),
 ADD COLUMN applied_by uuid REFERENCES app_users(id),
 ADD COLUMN applied_plan_id uuid REFERENCES digital_order_time_plan_versions(plan_version_id),
 ADD COLUMN result_late_minutes integer CHECK(result_late_minutes>=0),
 ADD CONSTRAINT digital_first_time_applied_facts CHECK(
   (state='applied' AND applied_by IS NOT NULL AND applied_by<>designer_id AND applied_plan_id IS NOT NULL AND result_late_minutes IS NOT NULL)
   OR (state<>'applied' AND applied_by IS NULL AND applied_plan_id IS NULL AND result_late_minutes IS NULL));
