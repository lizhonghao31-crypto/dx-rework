-- Read only the immutable configuration of this report. If a historical snapshot
-- cannot be attributed to that item's stored name, keep the snapshot verbatim.
CREATE FUNCTION rework_frozen_process_name(p_item_id uuid, p_snapshot text)
RETURNS text LANGUAGE sql STABLE AS $$
  SELECT COALESCE((
    SELECT item.custom_process_name FROM rework_process_configuration_items item
    WHERE item.configuration_item_id=p_item_id AND item.special_process_type='other_craft'
      AND item.process_name=p_snapshot
  ), p_snapshot)
$$;

-- Both functions still use the report's frozen configuration, settled quantity,
-- price and group shares. Change only their name projection, retaining later wrappers.
DO $migration$
DECLARE
  source_function regprocedure;
  original text;
  projection constant text := 'item.process_name,';
  replacement constant text :=
    'rework_frozen_process_name(item.configuration_item_id,item.process_name) AS process_name,';
BEGIN
  FOREACH source_function IN ARRAY ARRAY[
    'guard_wage_item_insert()'::regprocedure,
    'materialize_rework_wages_from_order_review_event_review_legacy(uuid,uuid,text)'::regprocedure
  ] LOOP
    original := pg_get_functiondef(source_function);
    IF (length(original)-length(replace(original,projection,''))) <> length(projection) THEN
      RAISE EXCEPTION 'unexpected wage process name projection in %',source_function;
    END IF;
    EXECUTE replace(original,projection,replacement);
  END LOOP;
END $migration$;
