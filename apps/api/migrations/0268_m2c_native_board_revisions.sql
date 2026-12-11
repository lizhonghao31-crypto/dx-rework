-- Same-source published board revisions. Do not rewrite first-round data.
CREATE TABLE digital_development_rounds (
 source_id uuid NOT NULL REFERENCES digital_production_sources(source_id),
 round_number integer NOT NULL CHECK(round_number>1),
 based_on_round integer NOT NULL CHECK(based_on_round=round_number-1),
 document_version integer NOT NULL CHECK(document_version>1),
 basis_version integer NOT NULL CHECK(document_version=basis_version+1),
 document jsonb NOT NULL CHECK(jsonb_typeof(document)='object'),
 board_brief jsonb NOT NULL CHECK(jsonb_typeof(board_brief)='object'),
 route_id uuid NOT NULL UNIQUE,
 native_order_id uuid NOT NULL REFERENCES pattern_room_orders(order_id),
 native_round_id uuid NOT NULL UNIQUE,
 material_task_id uuid NOT NULL REFERENCES digital_production_tasks(task_id),
 created_by uuid NOT NULL REFERENCES app_users(id),
 published_at timestamptz NOT NULL,
 PRIMARY KEY(source_id,round_number),
 UNIQUE(source_id,document_version),
 FOREIGN KEY(native_round_id,native_order_id) REFERENCES pattern_room_rounds(round_id,order_id)
);
CREATE TRIGGER digital_board_publication_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON digital_development_rounds
 FOR EACH STATEMENT EXECUTE FUNCTION guard_production_order_root_immutable();

CREATE TABLE digital_development_round_drafts (
 source_id uuid PRIMARY KEY REFERENCES digital_production_sources(source_id),
 based_on_round integer NOT NULL CHECK(based_on_round>0),
 basis_version integer NOT NULL CHECK(basis_version>0),
 version integer NOT NULL CHECK(version>0),
 payload jsonb NOT NULL CHECK(jsonb_typeof(payload)='object'),
 updated_by uuid NOT NULL REFERENCES app_users(id)
);
ALTER TABLE digital_production_tasks DROP CONSTRAINT digital_production_tasks_route_version_check,
 ADD CONSTRAINT digital_production_tasks_route_version_check CHECK (
   route_version=1 OR (node_key IN ('bulk_pattern','bulk_cutting','warehouse_preshrink') AND route_version>0 AND route_version IS NOT NULL)
   OR (node_key IN ('development_pattern','development_cutting','development_sewing','development_tail_check','development_confirmation') AND route_version>1));
ALTER TABLE digital_development_artifact_heads DROP CONSTRAINT digital_development_artifact_heads_round_number_check,
 ADD CONSTRAINT digital_development_artifact_heads_round_number_check CHECK(round_number>0);
ALTER TABLE digital_development_route_facts
 DROP CONSTRAINT digital_development_route_facts_kind_check,
 DROP CONSTRAINT digital_development_route_facts_route_version_check,
 ADD CONSTRAINT digital_development_route_facts_kind_check CHECK(kind IN ('车板完成','尾查通过','最终设计确认')),
 ADD CONSTRAINT digital_development_route_facts_route_version_check CHECK(route_version>0);

CREATE FUNCTION guard_native_development_board_round() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_TABLE_NAME='digital_production_tasks' THEN
  IF NEW.route_version>1 AND NEW.node_key IN ('development_pattern','development_cutting','development_sewing','development_tail_check','development_confirmation')
    AND NOT EXISTS(SELECT 1 FROM digital_development_rounds r JOIN digital_production_task_access a ON a.source_id=r.source_id
      WHERE r.route_id=NEW.route_instance_id AND r.round_number=NEW.route_version AND a.task_id=NEW.task_id
        AND a.task_kind=NEW.node_key AND a.production_order_id IS NULL) THEN
   RAISE EXCEPTION 'development task lacks exact board round' USING ERRCODE='23514';
  END IF;
 ELSIF TG_TABLE_NAME='digital_development_artifact_heads' THEN
  IF NEW.round_number>1 AND NOT EXISTS(SELECT 1 FROM digital_development_rounds r WHERE r.source_id=NEW.source_id AND r.round_number=NEW.round_number) THEN
   RAISE EXCEPTION 'paper artifact lacks exact board round' USING ERRCODE='23514';
  END IF;
 ELSIF NEW.route_version>1 AND NOT EXISTS(SELECT 1 FROM digital_development_rounds r
     JOIN digital_production_task_access a ON a.source_id=r.source_id
     JOIN digital_production_tasks t ON t.task_id=a.task_id AND t.route_instance_id=r.route_id
     WHERE r.source_id=NEW.source_id AND r.round_number=NEW.route_version
       AND t.route_version=NEW.route_version AND a.task_id=NEW.task_id) THEN
  RAISE EXCEPTION 'board event lacks exact source task and round' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER native_development_board_task_guard BEFORE INSERT OR UPDATE OF route_version,route_instance_id,node_key ON digital_production_tasks
 FOR EACH ROW EXECUTE FUNCTION guard_native_development_board_round();
CREATE TRIGGER native_development_board_artifact_guard BEFORE INSERT OR UPDATE OF source_id,round_number ON digital_development_artifact_heads
 FOR EACH ROW EXECUTE FUNCTION guard_native_development_board_round();
CREATE TRIGGER native_development_board_event_guard BEFORE INSERT ON digital_development_route_facts
 FOR EACH ROW EXECUTE FUNCTION guard_native_development_board_round();
REVOKE ALL ON digital_development_rounds,digital_development_round_drafts FROM PUBLIC;
