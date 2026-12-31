-- Freeze the good-piece count only when a report is actually saved. No
-- update to old reports, existing settlements or warehouse facts.
ALTER TABLE rework_work_reports ADD COLUMN receipt_good_limit bigint
  CHECK (receipt_good_limit IS NULL OR receipt_good_limit>=0);

CREATE FUNCTION rework_good_limit(target_order_id uuid)
RETURNS numeric LANGUAGE sql STABLE AS $$
  WITH source AS (
    SELECT w.source_receiving_batch_id batch_id,rework_receipt_identity(w) receipt_id,
           first_report.created_at cutoff,first_report.receipt_good_limit frozen
    FROM rework_orders w
    LEFT JOIN LATERAL (
      SELECT created_at,receipt_good_limit FROM rework_work_reports r
      WHERE r.rework_order_id=w.rework_order_id ORDER BY created_at,work_report_id LIMIT 1
    ) first_report ON true
    WHERE w.rework_order_id=target_order_id AND w.rework_kind='qc_rework'
      AND w.source_receiving_batch_id IS NOT NULL AND w.source_craft_qc_check_id IS NULL
      AND w.status<>'deleted'
  )
  -- Individual receipts carry their own corrections. Batch adjustments
  -- already include those deltas, so never add them a second time.
  SELECT coalesce(s.frozen, CASE
    WHEN s.receipt_id IS NOT NULL THEN (
      SELECT greatest(coalesce(c.actual_quantity,r.actual_quantity)-
                      coalesce(c.defective_quantity,r.defective_quantity),0)
      FROM receiving_receipts r JOIN operation_events creation ON creation.event_id=r.operation_event_id
      LEFT JOIN LATERAL (
        SELECT x.actual_quantity,x.defective_quantity FROM receiving_receipt_corrections x
        WHERE x.receipt_id=r.receipt_id AND (s.cutoff IS NULL OR x.created_at<=s.cutoff)
        ORDER BY x.created_at DESC,x.correction_id DESC LIMIT 1
      ) c ON true
      WHERE r.receiving_batch_id=s.batch_id AND r.receipt_id=s.receipt_id
        AND (s.cutoff IS NULL OR creation.created_at<=s.cutoff)
    )
    WHEN s.cutoff IS NULL THEN (
      SELECT greatest(coalesce(sum(r.actual_quantity-r.defective_quantity),0)
               +b.actual_quantity_adjustment-b.defective_quantity_adjustment,0)
      FROM receiving_batches b LEFT JOIN receiving_receipts r USING(receiving_batch_id)
      WHERE b.receiving_batch_id=s.batch_id GROUP BY b.receiving_batch_id
    )
    -- Pre-upgrade reports have no stored limit. The last audited batch
    -- correction/merge already covers all receipts then present. Add only
    -- further arrivals on this batch through the original first report.
    ELSE (
      WITH adjustment AS (
        SELECT created_at,(after_state->>'actualQuantity')::bigint
                 -coalesce((after_state->>'defectiveQuantity')::bigint,0) good
        FROM operation_events WHERE entity_type='receiving_batch' AND entity_id=s.batch_id::text
          AND action IN ('receiving.batch.correct','receiving.batch.merge') AND created_at<=s.cutoff
        ORDER BY created_at DESC,event_id DESC LIMIT 1
      )
      SELECT greatest(coalesce((SELECT good FROM adjustment),0)+coalesce(sum(r.actual_quantity-r.defective_quantity),0),0)
      FROM receiving_receipts r JOIN operation_events creation ON creation.event_id=r.operation_event_id
      WHERE r.receiving_batch_id=s.batch_id AND creation.created_at<=s.cutoff
        AND creation.created_at>coalesce((SELECT created_at FROM adjustment),'-infinity'::timestamptz)
        AND coalesce(creation.after_state->>'receivingBatchId',s.batch_id::text)=s.batch_id::text
    )
  END) FROM source s
$$;

CREATE OR REPLACE FUNCTION rework_original_quantity_bound(target_order_id uuid)
RETURNS TABLE(quantity numeric,unit text) LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN orders.source_craft_qc_check_id IS NOT NULL THEN
    least(coalesce((check_row.quantity_scope->>'problemQuantity')::numeric,0),orders.rework_quantity)
    ELSE coalesce(rework_good_limit(target_order_id),rework_source_receiving_actual_quantity(target_order_id)) END,
    CASE WHEN orders.source_craft_qc_check_id IS NOT NULL THEN '片' ELSE '件' END
  FROM rework_orders orders
  LEFT JOIN digital_factory_qc check_row ON check_row.check_id=orders.source_craft_qc_check_id
  WHERE orders.rework_order_id=target_order_id AND orders.status<>'deleted'
$$;

CREATE OR REPLACE FUNCTION rework_craft_quantity_ceiling(target_order_id uuid)
RETURNS numeric LANGUAGE sql STABLE AS $$
  SELECT coalesce(rework_good_limit(target_order_id),target.rework_quantity,rework_source_receiving_actual_quantity(target_order_id))
  FROM rework_orders target WHERE target.rework_order_id=target_order_id
    AND target.special_process_type='other_craft' AND target.rework_kind='qc_rework'
    AND target.status<>'deleted' AND (target.rework_quantity IS NOT NULL OR EXISTS(
      SELECT 1 FROM receiving_batches batch WHERE batch.receiving_batch_id=target.source_receiving_batch_id
        AND batch.deleted_at IS NULL))
$$;

CREATE FUNCTION freeze_rework_good_limit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='UPDATE' THEN
    IF NEW.receipt_good_limit IS DISTINCT FROM OLD.receipt_good_limit THEN
      RAISE EXCEPTION 'reported receipt quantity limit is immutable' USING ERRCODE='55000';
    END IF;
    RETURN NEW;
  END IF;
  PERFORM 1 FROM rework_orders work JOIN receiving_batches b ON b.receiving_batch_id=work.source_receiving_batch_id
    WHERE work.rework_order_id=NEW.rework_order_id AND work.rework_kind='qc_rework'
      AND work.source_craft_qc_check_id IS NULL FOR UPDATE OF work FOR SHARE OF b;
  NEW.receipt_good_limit:=rework_good_limit(NEW.rework_order_id);
  RETURN NEW;
END $$;
CREATE TRIGGER freeze_rework_good_limit BEFORE INSERT OR UPDATE OF receipt_good_limit ON rework_work_reports
  FOR EACH ROW EXECUTE FUNCTION freeze_rework_good_limit();

-- Validate the final state, not an intermediate step in a multi-person edit.
CREATE FUNCTION check_rework_good_total() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE cap numeric;
BEGIN
  cap:=rework_good_limit(NEW.rework_order_id);
  IF cap IS NOT NULL AND rework_reported_item_quantity(NEW.rework_order_id,NEW.configuration_item_id)>cap THEN
    RAISE EXCEPTION 'rework quantity exceeds source receiving actual quantity ceiling %',cap USING ERRCODE='23514';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER check_rework_good_total AFTER INSERT ON rework_work_reports
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_rework_good_total();
CREATE CONSTRAINT TRIGGER check_rework_good_revision_total AFTER INSERT ON rework_work_report_quantity_revisions
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_rework_good_total();

CREATE OR REPLACE FUNCTION guard_rework_work_report_quantity_revision()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  member_count integer;
  report_record record;
BEGIN
  SELECT report.rework_order_id,report.configuration_item_id,report.actual_quantity,
         report.status,target.status AS order_status,task.assignment_mode,
         count(member.person_id)::int AS member_count,
         (array_agg(member.person_id ORDER BY member.person_id))[1] AS person_id
  INTO report_record
  FROM rework_work_reports report
  JOIN rework_orders target ON target.rework_order_id=report.rework_order_id
  JOIN rework_work_tasks task ON task.work_task_id=report.work_task_id
  JOIN rework_work_task_members member ON member.work_task_id=task.work_task_id
  WHERE report.work_report_id=NEW.work_report_id
  GROUP BY report.rework_order_id,report.configuration_item_id,report.actual_quantity,
           report.status,target.status,task.assignment_mode;

  IF report_record.rework_order_id IS NULL
     OR report_record.status<>'submitted'
     OR (report_record.order_status<>'pending_order_review'
         AND NOT (report_record.order_status='in_progress' AND rework_good_limit(NEW.rework_order_id) IS NOT NULL))
     OR EXISTS(
       SELECT 1 FROM rework_work_report_rejections rejection
       WHERE rejection.work_report_id=NEW.work_report_id
     )
  THEN
    RAISE EXCEPTION 'quantity correction requires a valid N05 work report'
      USING ERRCODE='23514';
  END IF;

  member_count := report_record.member_count;
  IF report_record.assignment_mode<>'individual'
     OR member_count<>1 OR NEW.person_id IS DISTINCT FROM report_record.person_id THEN
    RAISE EXCEPTION 'quantity correction requires one individually reported person'
      USING ERRCODE='23514';
  END IF;

  IF NEW.rework_order_id IS DISTINCT FROM report_record.rework_order_id
     OR NEW.configuration_item_id IS DISTINCT FROM report_record.configuration_item_id
     OR NEW.original_quantity IS DISTINCT FROM report_record.actual_quantity
     OR NEW.revision_version<>COALESCE((
       SELECT max(existing.revision_version)+1
       FROM rework_work_report_quantity_revisions existing
       WHERE existing.work_report_id=NEW.work_report_id
     ),1)
  THEN
    RAISE EXCEPTION 'quantity correction identity, original fact or version is invalid'
      USING ERRCODE='23514';
  END IF;

  IF NOT EXISTS(
    SELECT 1 FROM operation_events event
    WHERE event.event_id=NEW.operation_event_id
      AND event.event_id=nullif(current_setting('dx_rework.quantity_correction_event_id',true),'')::uuid
      AND event.request_id=NEW.request_id
      AND event.request_id=nullif(current_setting('dx_rework.quantity_correction_request_id',true),'')
      AND event.actor_id=NEW.corrected_by
      AND event.authorization_capability='submission:audit'
      AND event.action='rework.work_report.quantity_correct'
      AND event.entity_type='work_report'
      AND event.entity_id=NEW.work_report_id::text
      AND event.after_state @> jsonb_build_object(
        'workReportId',NEW.work_report_id,
        'reworkOrderId',NEW.rework_order_id,
        'configurationItemId',NEW.configuration_item_id,
        'personId',NEW.person_id,
        'originalQuantity',NEW.original_quantity,
        'effectiveQuantity',NEW.effective_quantity,
        'correctionVersion',NEW.revision_version
      )
  ) THEN
    RAISE EXCEPTION 'quantity correction requires matching trusted audit event'
      USING ERRCODE='55000';
  END IF;

  RETURN NEW;
END;
$$;

-- Whole-batch garment orders without a digital QC event also retain their
-- original work limit. All other 0241 trigger paths are unchanged.
CREATE OR REPLACE FUNCTION guard_rework_source_receiving_quantity_ceiling()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  target_order_id uuid;
  submitted_quantity numeric;
  receiving_ceiling numeric;
  target_item_id uuid;
  independent_craft boolean;
  source_ceiling numeric;
  source_unit text;
  is_digital boolean;
BEGIN
  CASE TG_TABLE_NAME
    WHEN 'rework_process_configuration_items' THEN
      SELECT configuration.rework_order_id INTO target_order_id
      FROM rework_process_configurations configuration
      WHERE configuration.configuration_id = NEW.configuration_id;
      submitted_quantity := NEW.planned_quantity;
    WHEN 'rework_process_quantity_adjustments' THEN
      target_order_id := NEW.rework_order_id;
      submitted_quantity := NEW.requested_planned_quantity;
    WHEN 'rework_work_reports' THEN
      target_order_id := NEW.rework_order_id;
      target_item_id := NEW.configuration_item_id;
      submitted_quantity := NEW.actual_quantity;
    WHEN 'rework_work_report_quantity_revisions' THEN
      target_order_id := NEW.rework_order_id;
      target_item_id := NEW.configuration_item_id;
      submitted_quantity := NEW.effective_quantity;
    WHEN 'rework_tail_inspection_reports' THEN
      target_order_id := NEW.rework_order_id;
      submitted_quantity := NEW.returned_quantity;
    WHEN 'rework_tail_completion_quantities' THEN
      SELECT confirmation.rework_order_id INTO target_order_id
      FROM rework_tail_completion_confirmations confirmation
      WHERE confirmation.confirmation_id = NEW.confirmation_id;
      target_item_id := NEW.configuration_item_id;
      submitted_quantity := greatest(
        NEW.worker_reported_quantity,
        NEW.tail_reported_quantity,
        NEW.final_confirmed_quantity
      );
    ELSE
      RAISE EXCEPTION 'unsupported receiving quantity ceiling table: %', TG_TABLE_NAME;
  END CASE;

  SELECT ro.source_craft_qc_check_id IS NOT NULL OR ro.source_garment_qc_event_id IS NOT NULL
  INTO is_digital FROM rework_orders ro WHERE ro.rework_order_id=target_order_id;
  IF is_digital THEN
  SELECT bound.quantity,bound.unit INTO source_ceiling,source_unit FROM rework_original_quantity_bound(target_order_id) bound;
  IF source_ceiling IS NOT NULL AND submitted_quantity>source_ceiling THEN
    IF source_unit='片' THEN
      RAISE EXCEPTION 'rework quantity exceeds source craft issue quantity ceiling %',source_ceiling USING ERRCODE='23514';
    END IF;
    RAISE EXCEPTION 'rework quantity exceeds source receiving actual quantity ceiling %',source_ceiling USING ERRCODE='23514';
  END IF;
  RETURN NEW;
  END IF;
  IF TG_TABLE_NAME='rework_process_configuration_items' THEN
    IF NEW.special_process_type='other_craft' THEN RETURN NEW; END IF;
  END IF;
  SELECT item.special_process_type = 'other_craft' INTO independent_craft
  FROM rework_process_configuration_items item
  WHERE item.configuration_item_id = target_item_id;
  IF independent_craft THEN
    receiving_ceiling := rework_craft_quantity_ceiling(target_order_id);
    IF submitted_quantity > receiving_ceiling THEN
      RAISE EXCEPTION 'custom craft quantity exceeds rework order quantity ceiling %', receiving_ceiling
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;

  receiving_ceiling := coalesce(rework_good_limit(target_order_id),rework_source_receiving_actual_quantity(target_order_id));
  IF receiving_ceiling IS NOT NULL AND submitted_quantity > receiving_ceiling THEN
    RAISE EXCEPTION 'rework quantity exceeds source receiving actual quantity ceiling %', receiving_ceiling
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
