-- A rework references the existing step, physical facts and quotation. It is
-- not another quote, approval or execution ledger, and performs no backfill.
CREATE TABLE digital_development_craft_reworks (
 rework_id uuid PRIMARY KEY,
 source_id uuid NOT NULL REFERENCES digital_production_sources(source_id),
 document_round integer NOT NULL CHECK (document_round>0),
 document_version integer NOT NULL CHECK (document_version>0),
 step_id uuid NOT NULL REFERENCES digital_timeline_craft_steps(step_id),
 attempt integer NOT NULL CHECK (attempt>0),
 original_sample_fact_id uuid NOT NULL REFERENCES digital_development_route_facts(fact_id),
 problem text NOT NULL CHECK (length(btrim(problem)) BETWEEN 1 AND 1000),
 quote_id uuid NOT NULL REFERENCES digital_quotation_documents(quote_id),
 quote_row_id uuid NOT NULL,
 original_decision_id uuid NOT NULL REFERENCES digital_secondary_craft_quote_decisions(decision_id),
 price_choice text NOT NULL CHECK (price_choice IN ('keep','requote')),
 price_restored_at timestamptz,
 price_restored_by uuid REFERENCES app_users(id),
 task_id uuid REFERENCES digital_production_tasks(task_id),
 version integer NOT NULL DEFAULT 1 CHECK (version>0),
 created_by uuid NOT NULL REFERENCES app_users(id),
 created_at timestamptz NOT NULL,
 closed_at timestamptz,
 CHECK ((price_restored_at IS NULL)=(price_restored_by IS NULL)),
 CHECK (price_choice='requote' OR price_restored_at IS NULL),
 UNIQUE (source_id,step_id,attempt),
 UNIQUE (source_id,original_sample_fact_id),
 UNIQUE (task_id),
 UNIQUE (rework_id,quote_id,quote_row_id)
);
CREATE UNIQUE INDEX digital_development_craft_reworks_active_step
 ON digital_development_craft_reworks(source_id,step_id) WHERE closed_at IS NULL;
CREATE UNIQUE INDEX digital_development_craft_reworks_active_quote_row
 ON digital_development_craft_reworks(quote_id,quote_row_id) WHERE closed_at IS NULL;

ALTER TABLE digital_secondary_craft_quote_revisions ADD COLUMN craft_rework_id uuid;
ALTER TABLE digital_secondary_craft_quote_revisions ADD CONSTRAINT secondary_craft_revision_rework_row
 FOREIGN KEY (craft_rework_id,quote_id,row_id)
 REFERENCES digital_development_craft_reworks(rework_id,quote_id,quote_row_id);
CREATE INDEX secondary_craft_revision_rework_link ON digital_secondary_craft_quote_revisions(craft_rework_id,revision DESC)
 WHERE craft_rework_id IS NOT NULL;
REVOKE ALL ON digital_development_craft_reworks FROM PUBLIC;
GRANT SELECT,INSERT,UPDATE ON digital_development_craft_reworks TO CURRENT_USER;

CREATE FUNCTION guard_development_craft_rework_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'craft rework history cannot be removed' USING ERRCODE='23514'; END IF;
 IF ROW(NEW.rework_id,NEW.source_id,NEW.document_round,NEW.document_version,NEW.step_id,NEW.attempt,
  NEW.original_sample_fact_id,NEW.problem,NEW.quote_id,NEW.quote_row_id,NEW.original_decision_id,NEW.price_choice,NEW.created_by,NEW.created_at)
  IS DISTINCT FROM ROW(OLD.rework_id,OLD.source_id,OLD.document_round,OLD.document_version,OLD.step_id,OLD.attempt,
  OLD.original_sample_fact_id,OLD.problem,OLD.quote_id,OLD.quote_row_id,OLD.original_decision_id,OLD.price_choice,OLD.created_by,OLD.created_at)
  OR OLD.closed_at IS NOT NULL OR NEW.version<>OLD.version+1
  OR (OLD.task_id IS NOT NULL AND NEW.task_id IS DISTINCT FROM OLD.task_id)
  OR (OLD.price_restored_at IS NOT NULL AND (NEW.price_restored_at,NEW.price_restored_by) IS DISTINCT FROM (OLD.price_restored_at,OLD.price_restored_by))
 THEN RAISE EXCEPTION 'craft rework version or origin cannot be replaced' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER preserve_development_craft_rework_history BEFORE UPDATE OR DELETE ON digital_development_craft_reworks
 FOR EACH ROW EXECUTE FUNCTION guard_development_craft_rework_history();
