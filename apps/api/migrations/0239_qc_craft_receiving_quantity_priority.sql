-- Keep the receiving guard for its existing paths. An independent craft uses
-- the same order quantity as N05/N06 for reports and their effective revisions.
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
BEGIN
  CASE TG_TABLE_NAME
    WHEN 'rework_process_configuration_items' THEN
      SELECT configuration.rework_order_id INTO target_order_id
      FROM rework_process_configurations configuration
      WHERE configuration.configuration_id = NEW.configuration_id;
      IF NEW.special_process_type = 'other_craft' THEN
        RETURN NEW;
      END IF;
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

  receiving_ceiling := rework_source_receiving_actual_quantity(target_order_id);
  IF receiving_ceiling IS NOT NULL AND submitted_quantity > receiving_ceiling THEN
    RAISE EXCEPTION 'rework quantity exceeds source receiving actual quantity ceiling %', receiving_ceiling
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
