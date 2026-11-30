-- Existing pending confirmations retain their original version and rows.
ALTER TABLE rework_tail_completion_confirmations
  ADD COLUMN independent_craft_snapshot boolean NOT NULL DEFAULT false;
ALTER TABLE rework_tail_completion_confirmations
  ALTER COLUMN independent_craft_snapshot SET DEFAULT true,
  ADD CONSTRAINT new_confirmation_requires_craft_snapshot CHECK(independent_craft_snapshot) NOT VALID;

CREATE FUNCTION rework_craft_quantity_ceiling(target_order_id uuid)
RETURNS numeric LANGUAGE sql STABLE AS $$
  SELECT COALESCE(target.rework_quantity,rework_source_receiving_actual_quantity(target_order_id))
  FROM rework_orders target WHERE target.rework_order_id=target_order_id
    AND target.special_process_type='other_craft' AND target.rework_kind='qc_rework'
    AND target.status<>'deleted' AND (target.rework_quantity IS NOT NULL OR EXISTS(
      SELECT 1 FROM receiving_batches batch WHERE batch.receiving_batch_id=target.source_receiving_batch_id
        AND batch.deleted_at IS NULL))
$$;

CREATE FUNCTION rework_lock_craft_quantity_source(target_order_id uuid)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM rework_orders WHERE rework_order_id=target_order_id FOR SHARE NOWAIT;
  PERFORM 1 FROM rework_orders target JOIN receiving_batches batch
    ON batch.receiving_batch_id=target.source_receiving_batch_id
  WHERE target.rework_order_id=target_order_id AND target.rework_quantity IS NULL
    AND target.special_process_type='other_craft' FOR SHARE OF batch NOWAIT;
END $$;

CREATE FUNCTION rework_reported_item_quantity(target_order_id uuid,target_item_id uuid)
RETURNS numeric LANGUAGE sql STABLE AS $$
  SELECT sum(rework_work_report_effective_quantity(report.work_report_id))
  FROM rework_work_reports report
  WHERE report.rework_order_id=target_order_id AND report.configuration_item_id=target_item_id
    AND report.status='submitted' AND NOT EXISTS(
      SELECT 1 FROM rework_work_report_rejections rejection WHERE rejection.work_report_id=report.work_report_id)
$$;

CREATE FUNCTION rework_check_independent_craft(target_order_id uuid)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE ceiling numeric; effective numeric;
BEGIN
  PERFORM rework_lock_craft_quantity_source(target_order_id);
  ceiling := rework_craft_quantity_ceiling(target_order_id);
  SELECT rework_reported_item_quantity(target_order_id,item.configuration_item_id) INTO effective
  FROM rework_process_configurations configuration JOIN rework_process_configuration_items item USING(configuration_id)
  WHERE configuration.rework_order_id=target_order_id AND configuration.status='approved'
    AND item.special_process_type='other_craft';
  IF ceiling IS NULL OR effective IS NULL OR effective<=0 OR effective>ceiling THEN
    RAISE EXCEPTION 'independent process requires positive effective reports within this order quantity ceiling %',ceiling USING ERRCODE='23514';
  END IF;
END $$;

-- Resolve an old omitted row only through the original worker snapshot's
-- configuration and the custom item's facts effective at that confirmation.
CREATE FUNCTION rework_legacy_craft_confirmation(target_confirmation_id uuid)
RETURNS TABLE(configuration_item_id uuid,quantity numeric,unit_price numeric)
LANGUAGE sql STABLE AS $$
  SELECT item.configuration_item_id,sum(COALESCE(revision.effective_quantity,report.actual_quantity)),item.unit_price
  FROM rework_tail_completion_confirmations confirmation
  JOIN rework_process_configurations config ON config.rework_order_id=confirmation.rework_order_id
  JOIN rework_process_configuration_items item ON item.configuration_id=config.configuration_id AND item.special_process_type='other_craft'
  JOIN rework_work_reports report ON report.rework_order_id=config.rework_order_id AND report.configuration_item_id=item.configuration_item_id
    AND report.status='submitted' AND report.created_at<=confirmation.confirmed_at
  LEFT JOIN LATERAL (
    SELECT rev.effective_quantity FROM rework_work_report_quantity_revisions rev WHERE rev.work_report_id=report.work_report_id
      AND rev.corrected_at<=confirmation.confirmed_at ORDER BY rev.revision_version DESC LIMIT 1
  ) revision ON true
  WHERE confirmation.confirmation_id=target_confirmation_id AND NOT confirmation.independent_craft_snapshot
    AND item.unit_price IS NOT NULL AND EXISTS(
      SELECT 1 FROM rework_tail_completion_quantities saved JOIN rework_process_configuration_items worker
        ON worker.configuration_item_id=saved.configuration_item_id AND worker.configuration_id=config.configuration_id
        AND worker.execution_kind='worker' WHERE saved.confirmation_id=confirmation.confirmation_id)
    AND NOT EXISTS(SELECT 1 FROM rework_work_report_rejections rejected WHERE rejected.work_report_id=report.work_report_id
      AND rejected.rejected_at<=confirmation.confirmed_at)
  GROUP BY item.configuration_item_id,item.unit_price
$$;

CREATE OR REPLACE FUNCTION guard_rework_tail_completion_quantity()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  target_order_id uuid;
  tail_required boolean;
  independent boolean;
  worker_quantity numeric(18,2);
  tail_quantity numeric(18,2);
BEGIN
  SELECT confirmation.rework_order_id,target.tail_inspection_required,target.special_process_type IS NOT DISTINCT FROM 'other_craft'
    INTO target_order_id,tail_required,independent
  FROM rework_tail_completion_confirmations confirmation
  JOIN rework_orders target ON target.rework_order_id=confirmation.rework_order_id
  WHERE confirmation.confirmation_id=NEW.confirmation_id
    AND confirmation.workflow_stage='pending_ie_review'
    AND confirmation.operation_event_id=nullif(current_setting('dx_rework.rework_event_id',true),'')::uuid
    AND confirmation.request_id=nullif(current_setting('dx_rework.rework_request_id',true),'')
  FOR SHARE OF confirmation,target;
  IF target_order_id IS NULL THEN RAISE EXCEPTION 'quantity line lacks active final confirmation' USING ERRCODE='55000'; END IF;

  SELECT COALESCE(sum(rework_work_report_effective_quantity(report.work_report_id)),0) INTO worker_quantity
  FROM rework_work_reports report
  JOIN rework_process_configuration_items item ON item.configuration_item_id=report.configuration_item_id
  JOIN rework_process_configurations configuration ON configuration.configuration_id=item.configuration_id
  WHERE report.rework_order_id=target_order_id
    AND report.configuration_item_id=NEW.configuration_item_id
    AND (item.execution_kind='worker' OR (independent AND item.special_process_type='other_craft'))
    AND configuration.rework_order_id=target_order_id AND configuration.status='approved'
    AND report.status='submitted'
    AND NOT EXISTS(SELECT 1 FROM rework_work_report_rejections rejection WHERE rejection.work_report_id=report.work_report_id);

  IF independent THEN
    IF worker_quantity<=0 OR NEW.worker_reported_quantity<>worker_quantity
       OR NEW.final_confirmed_quantity<>worker_quantity OR NEW.tail_reported_quantity<>0 THEN
      RAISE EXCEPTION 'final quantity must match this process effective reports' USING ERRCODE='23514';
    END IF;
    PERFORM rework_check_independent_craft(target_order_id);
    RETURN NEW;
  END IF;

  SELECT COALESCE(sum(rework_work_report_effective_quantity(report.work_report_id)),0) INTO tail_quantity
  FROM rework_work_reports report
  JOIN rework_process_configuration_items item ON item.configuration_item_id=report.configuration_item_id
  WHERE report.rework_order_id=target_order_id
    AND item.execution_kind='tail_inspection'
    AND report.status='submitted'
    AND NOT EXISTS(SELECT 1 FROM rework_work_report_rejections rejection WHERE rejection.work_report_id=report.work_report_id);

  IF worker_quantity<=0 OR NEW.worker_reported_quantity<>worker_quantity THEN
    RAISE EXCEPTION 'final quantity line does not match immutable worker facts' USING ERRCODE='23514';
  END IF;

  IF tail_required THEN
    IF worker_quantity>tail_quantity
       OR NEW.tail_reported_quantity<>tail_quantity
       OR NEW.final_confirmed_quantity<>worker_quantity
    THEN
      RAISE EXCEPTION 'final quantity requires positive worker facts not exceeding whole-inspection facts' USING ERRCODE='23514';
    END IF;
  ELSIF tail_quantity<>0 OR NEW.tail_reported_quantity<>0 OR NEW.final_confirmed_quantity<>worker_quantity THEN
    RAISE EXCEPTION 'no-tail final quantity must equal immutable worker facts' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION guard_rework_order_review_insert()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  unified_execution boolean;
  tail_required boolean;
  independent boolean;
  tail_process_count bigint;
BEGIN
  SELECT target.tail_inspection_required,target.special_process_type IS NOT DISTINCT FROM 'other_craft'
  INTO tail_required,independent
  FROM rework_orders target
  WHERE target.rework_order_id=NEW.rework_order_id
    AND target.status='pending_final_quantity_ie_review';
  IF tail_required IS NULL
  THEN RAISE EXCEPTION 'order is not pending IE final-quantity review' USING ERRCODE='23514'; END IF;

  SELECT configuration.unified_execution_required INTO unified_execution
  FROM rework_process_configurations configuration
  WHERE configuration.rework_order_id=NEW.rework_order_id AND configuration.status='approved' LIMIT 1;

  IF unified_execution IS NULL OR EXISTS(
    SELECT 1 FROM rework_process_configurations configuration
    JOIN rework_process_configuration_items item USING(configuration_id)
    WHERE configuration.rework_order_id=NEW.rework_order_id AND configuration.status='approved' AND item.unit_price IS NULL
  ) THEN RAISE EXCEPTION 'every IE-approved process requires a price' USING ERRCODE='23514'; END IF;

  SELECT count(*) INTO tail_process_count
  FROM rework_process_configurations configuration
  JOIN rework_process_configuration_items item USING(configuration_id)
  WHERE configuration.rework_order_id=NEW.rework_order_id
    AND configuration.status='approved'
    AND item.execution_kind='tail_inspection';

  IF unified_execution AND (
    (tail_required AND tail_process_count<>1)
    OR (NOT tail_required AND tail_process_count>1)
  ) THEN RAISE EXCEPTION 'unified execution tail-inspection process does not match the order decision' USING ERRCODE='23514'; END IF;

  IF NOT EXISTS(
    SELECT 1 FROM rework_tail_completion_confirmations confirmation
    JOIN rework_tail_completion_reviews review ON review.confirmation_id=confirmation.confirmation_id AND review.decision='approved'
    WHERE confirmation.rework_order_id=NEW.rework_order_id AND confirmation.workflow_stage='pending_ie_review'
      AND review.reviewed_by=NEW.reviewed_by
      AND review.operation_event_id=nullif(current_setting('dx_rework.rework_event_id',true),'')::uuid
      AND review.request_id=nullif(current_setting('dx_rework.rework_request_id',true),'')
  ) THEN RAISE EXCEPTION 'approved IE final-quantity review is required' USING ERRCODE='23514'; END IF;

  IF EXISTS(
    SELECT 1 FROM rework_work_tasks task
    WHERE task.rework_order_id=NEW.rework_order_id AND task.status='active'
      AND NOT EXISTS(SELECT 1 FROM rework_work_reports report WHERE report.work_task_id=task.work_task_id AND report.status='submitted'
        AND NOT EXISTS(SELECT 1 FROM rework_work_report_rejections rejection WHERE rejection.work_report_id=report.work_report_id))
  ) THEN RAISE EXCEPTION 'every active execution task requires a valid report' USING ERRCODE='23514'; END IF;

  IF NOT independent AND NOT unified_execution AND tail_required AND EXISTS(
    SELECT 1 FROM rework_tail_inspection_assignments assignment
    WHERE assignment.rework_order_id=NEW.rework_order_id AND assignment.revoked_at IS NULL
      AND NOT EXISTS(SELECT 1 FROM rework_tail_inspection_reports report
        WHERE report.tail_inspection_assignment_id=assignment.tail_inspection_assignment_id AND report.status='submitted')
  ) THEN RAISE EXCEPTION 'every active legacy tail inspector requires a submitted count' USING ERRCODE='23514'; END IF;

  IF independent THEN
    PERFORM rework_check_independent_craft(NEW.rework_order_id);
    IF EXISTS(
      SELECT 1 FROM rework_tail_completion_reviews review
      JOIN rework_tail_completion_confirmations confirmation USING(confirmation_id)
      JOIN rework_process_configurations config ON config.rework_order_id=confirmation.rework_order_id AND config.status='approved'
      JOIN rework_process_configuration_items item USING(configuration_id)
      LEFT JOIN rework_tail_completion_quantities quantity ON quantity.confirmation_id=confirmation.confirmation_id
        AND quantity.configuration_item_id=item.configuration_item_id
      LEFT JOIN LATERAL rework_legacy_craft_confirmation(confirmation.confirmation_id) legacy
        ON legacy.configuration_item_id=item.configuration_item_id
      WHERE confirmation.rework_order_id=NEW.rework_order_id AND review.decision='approved'
        AND review.operation_event_id=nullif(current_setting('dx_rework.rework_event_id',true),'')::uuid
        AND (COALESCE(quantity.final_confirmed_quantity,legacy.quantity) IS NULL
          OR COALESCE(quantity.final_confirmed_quantity,legacy.quantity) IS DISTINCT FROM
             rework_reported_item_quantity(NEW.rework_order_id,item.configuration_item_id))
    ) THEN RAISE EXCEPTION 'confirmation lacks matching frozen process quantity' USING ERRCODE='23514'; END IF;
  END IF;

  IF NOT independent AND unified_execution AND tail_required AND EXISTS(
    WITH tail_total AS (
      SELECT COALESCE(sum(rework_work_report_effective_quantity(report.work_report_id)),0) AS quantity
      FROM rework_work_reports report
      JOIN rework_process_configuration_items item ON item.configuration_item_id=report.configuration_item_id
      WHERE report.rework_order_id=NEW.rework_order_id AND item.execution_kind='tail_inspection' AND report.status='submitted'
        AND NOT EXISTS(SELECT 1 FROM rework_work_report_rejections rejection WHERE rejection.work_report_id=report.work_report_id)
    )
    SELECT 1 FROM rework_process_configurations configuration
    JOIN rework_process_configuration_items item ON item.configuration_id=configuration.configuration_id
    CROSS JOIN tail_total
    LEFT JOIN LATERAL (
      SELECT COALESCE(sum(rework_work_report_effective_quantity(report.work_report_id)),0) AS quantity
      FROM rework_work_reports report
      WHERE report.rework_order_id=NEW.rework_order_id AND report.configuration_item_id=item.configuration_item_id AND report.status='submitted'
        AND NOT EXISTS(SELECT 1 FROM rework_work_report_rejections rejection WHERE rejection.work_report_id=report.work_report_id)
    ) worker ON true
    WHERE configuration.rework_order_id=NEW.rework_order_id AND configuration.status='approved' AND item.execution_kind='worker'
      AND worker.quantity>tail_total.quantity
  ) THEN RAISE EXCEPTION 'worker count cannot exceed unified whole-inspection count' USING ERRCODE='23514'; END IF;

  IF NOT independent AND NOT unified_execution AND tail_required AND EXISTS(
    SELECT 1 FROM rework_process_configurations configuration
    JOIN rework_process_configuration_items item ON item.configuration_id=configuration.configuration_id
    LEFT JOIN LATERAL (
      SELECT COALESCE(sum(report.actual_quantity),0) AS quantity FROM rework_work_reports report
      WHERE report.rework_order_id=NEW.rework_order_id AND report.configuration_item_id=item.configuration_item_id AND report.status='submitted'
        AND NOT EXISTS(SELECT 1 FROM rework_work_report_rejections rejection WHERE rejection.work_report_id=report.work_report_id)
    ) worker ON true
    LEFT JOIN LATERAL (
      SELECT COALESCE(sum(report_item.inspected_quantity),0) AS quantity
      FROM rework_tail_inspection_report_items report_item
      JOIN rework_tail_inspection_reports report ON report.tail_inspection_report_id=report_item.tail_inspection_report_id AND report.status='submitted'
      JOIN rework_tail_inspection_assignments assignment ON assignment.tail_inspection_assignment_id=report.tail_inspection_assignment_id AND assignment.revoked_at IS NULL
      WHERE report.rework_order_id=NEW.rework_order_id AND report_item.configuration_item_id=item.configuration_item_id
    ) tail_checked ON true
    WHERE configuration.rework_order_id=NEW.rework_order_id AND configuration.status='approved' AND worker.quantity>tail_checked.quantity
  ) THEN RAISE EXCEPTION 'worker count cannot exceed legacy tail inspection count' USING ERRCODE='23514'; END IF;

  IF EXISTS(
    SELECT 1 FROM rework_work_reports report
    WHERE report.rework_order_id=NEW.rework_order_id AND report.status='submitted'
      AND NOT EXISTS(SELECT 1 FROM rework_work_report_rejections rejection WHERE rejection.work_report_id=report.work_report_id)
      AND report.group_amount<=0
  ) THEN RAISE EXCEPTION 'every valid report requires generated wages' USING ERRCODE='23514'; END IF;

  PERFORM require_whole_order_review_event('rework.final_quantity.ie_review','process:review',NEW.rework_order_id,NEW.reviewed_by);
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION guard_rework_tail_completion_price_insert()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS(
    SELECT 1
    FROM rework_tail_completion_confirmations confirmation
    JOIN rework_process_configurations configuration
      ON configuration.rework_order_id=confirmation.rework_order_id
     AND configuration.status='approved'
    JOIN rework_process_configuration_items item
      ON item.configuration_id=configuration.configuration_id
     AND item.configuration_item_id=NEW.configuration_item_id
    JOIN operation_events event
      ON event.event_id=confirmation.operation_event_id
     AND event.request_id=confirmation.request_id
    WHERE confirmation.confirmation_id=NEW.confirmation_id
      AND confirmation.price_snapshot_required
      AND confirmation.operation_event_id=nullif(current_setting('dx_rework.rework_event_id',true),'')::uuid
      AND confirmation.request_id=nullif(current_setting('dx_rework.rework_request_id',true),'')
      AND event.action='rework.tail_completion.confirm'
      AND event.authorization_capability='submission:audit'
      AND item.unit_price=NEW.original_unit_price
      AND (item.special_process_type IS DISTINCT FROM 'other_craft' OR NEW.proposed_unit_price=item.unit_price)
  ) THEN RAISE EXCEPTION 'final price must snapshot the current approved process under the N05 event'
    USING ERRCODE='55000'; END IF;
  RETURN NEW;
END;
$$;
CREATE OR REPLACE FUNCTION guard_rework_order_review_price_snapshot()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  target_confirmation_id uuid;
  snapshot_required boolean;
BEGIN
  IF NOT EXISTS(
    SELECT 1 FROM operation_events event
    WHERE event.event_id=nullif(current_setting('dx_rework.rework_event_id',true),'')::uuid
      AND event.request_id=nullif(current_setting('dx_rework.rework_request_id',true),'')
      AND event.action='rework.final_quantity.ie_review'
      AND event.authorization_capability='process:review'
      AND event.entity_type='rework_order'
      AND event.entity_id=NEW.rework_order_id::text
  ) THEN RETURN NEW; END IF;

  SELECT confirmation.confirmation_id,confirmation.price_snapshot_required
  INTO target_confirmation_id,snapshot_required
  FROM rework_tail_completion_confirmations confirmation
  JOIN rework_tail_completion_reviews review
    ON review.confirmation_id=confirmation.confirmation_id
   AND review.decision='approved'
  WHERE confirmation.rework_order_id=NEW.rework_order_id
    AND review.operation_event_id=nullif(current_setting('dx_rework.rework_event_id',true),'')::uuid
    AND review.request_id=nullif(current_setting('dx_rework.rework_request_id',true),'');

  IF target_confirmation_id IS NULL THEN
    RAISE EXCEPTION 'order review lacks the approved N06 confirmation'
      USING ERRCODE='55000';
  END IF;

  IF snapshot_required AND (
    EXISTS(
      SELECT 1
      FROM rework_process_configurations configuration
      JOIN rework_process_configuration_items item USING(configuration_id)
      LEFT JOIN rework_tail_completion_prices price
        ON price.confirmation_id=target_confirmation_id
       AND price.configuration_item_id=item.configuration_item_id
      WHERE configuration.rework_order_id=NEW.rework_order_id
        AND configuration.status='approved'
        AND (item.execution_kind='worker' OR (item.special_process_type='other_craft' AND EXISTS(SELECT 1 FROM rework_orders target WHERE target.rework_order_id=NEW.rework_order_id AND target.special_process_type='other_craft')))
        AND (price.configuration_item_id IS NULL OR item.unit_price<>price.proposed_unit_price)
        AND NOT EXISTS(SELECT 1 FROM rework_legacy_craft_confirmation(target_confirmation_id) legacy
                       WHERE legacy.configuration_item_id=item.configuration_item_id AND price.configuration_item_id IS NULL)
    )
    OR EXISTS(
      SELECT 1
      FROM rework_tail_completion_prices price
      WHERE price.confirmation_id=target_confirmation_id
        AND NOT EXISTS(
          SELECT 1
          FROM rework_process_configurations configuration
          JOIN rework_process_configuration_items item USING(configuration_id)
          WHERE configuration.rework_order_id=NEW.rework_order_id
            AND configuration.status='approved'
            AND (item.execution_kind='worker' OR (item.special_process_type='other_craft' AND EXISTS(SELECT 1 FROM rework_orders target WHERE target.rework_order_id=NEW.rework_order_id AND target.special_process_type='other_craft')))
            AND item.configuration_item_id=price.configuration_item_id
        )
    )
  ) THEN RAISE EXCEPTION 'IE-approved final prices must exactly cover the active process configuration'
    USING ERRCODE='23514'; END IF;
  RETURN NEW;
END;
$$;
