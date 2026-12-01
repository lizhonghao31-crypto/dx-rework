CREATE TABLE digital_development_print_sheets (
  sheet_id uuid PRIMARY KEY,
  source_id uuid NOT NULL REFERENCES digital_production_sources(source_id),
  source_round integer NOT NULL CHECK (source_round > 0),
  source_document_version integer NOT NULL CHECK (source_document_version > 0),
  sheet_number integer NOT NULL CHECK (sheet_number > 0),
  saved_at timestamptz NOT NULL,
  saved_by uuid NOT NULL REFERENCES app_users(id),
  parent_sheet_id uuid,
  layout_version integer NOT NULL CHECK (layout_version = 1),
  print_snapshot jsonb NOT NULL,
  editable_layers jsonb NOT NULL,
  UNIQUE (source_id, sheet_number),
  UNIQUE (source_id, sheet_id),
  FOREIGN KEY (source_id, parent_sheet_id) REFERENCES digital_development_print_sheets(source_id, sheet_id),
  CHECK (parent_sheet_id IS DISTINCT FROM sheet_id)
);

CREATE TABLE digital_development_print_sheet_files (
  sheet_id uuid NOT NULL REFERENCES digital_development_print_sheets(sheet_id),
  attachment_id uuid NOT NULL REFERENCES attachments(attachment_id),
  sha256 char(64) NOT NULL,
  PRIMARY KEY (sheet_id, attachment_id)
);
CREATE INDEX digital_development_print_sheet_file_retention
  ON digital_development_print_sheet_files (attachment_id);

REVOKE ALL ON digital_development_print_sheets, digital_development_print_sheet_files FROM PUBLIC;
GRANT SELECT, INSERT ON digital_development_print_sheets, digital_development_print_sheet_files TO CURRENT_USER;

CREATE FUNCTION prevent_development_print_sheet_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Saved development print sheets and their file references are immutable' USING ERRCODE = '55000';
END;
$$;

CREATE TRIGGER development_print_sheet_immutable BEFORE UPDATE OR DELETE ON digital_development_print_sheets
FOR EACH ROW EXECUTE FUNCTION prevent_development_print_sheet_change();
CREATE TRIGGER development_print_sheet_file_immutable BEFORE UPDATE OR DELETE ON digital_development_print_sheet_files
FOR EACH ROW EXECUTE FUNCTION prevent_development_print_sheet_change();
