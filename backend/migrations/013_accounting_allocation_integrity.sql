CREATE UNIQUE INDEX IF NOT EXISTS departments_workspace_id_entity_unique
  ON departments (workspace_id, id, legal_entity_id);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'cost_centres_same_entity_department'
      AND conrelid = 'cost_centres'::regclass
  ) THEN
    ALTER TABLE cost_centres
      ADD CONSTRAINT cost_centres_same_entity_department
      FOREIGN KEY (workspace_id, department_id, legal_entity_id)
      REFERENCES departments(workspace_id, id, legal_entity_id)
      ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'ledger_mappings_same_entity_department'
      AND conrelid = 'ledger_mappings'::regclass
  ) THEN
    ALTER TABLE ledger_mappings
      ADD CONSTRAINT ledger_mappings_same_entity_department
      FOREIGN KEY (workspace_id, department_id, legal_entity_id)
      REFERENCES departments(workspace_id, id, legal_entity_id)
      ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'voucher_lines_same_entity_department'
      AND conrelid = 'voucher_lines'::regclass
  ) THEN
    ALTER TABLE voucher_lines
      ADD CONSTRAINT voucher_lines_same_entity_department
      FOREIGN KEY (workspace_id, department_id, legal_entity_id)
      REFERENCES departments(workspace_id, id, legal_entity_id)
      ON DELETE RESTRICT;
  END IF;
END
$$;

CREATE OR REPLACE FUNCTION app.prevent_ledger_mapping_rewrite()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status <> 'draft' THEN
      RAISE EXCEPTION 'Activated ledger mappings cannot be deleted; create a new mapping version';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.status <> 'draft'
    AND (to_jsonb(NEW) - 'status') IS DISTINCT FROM (to_jsonb(OLD) - 'status') THEN
    RAISE EXCEPTION 'Activated ledger mappings are immutable; create a new mapping version';
  END IF;
  IF OLD.status = 'active' AND NEW.status NOT IN ('active', 'superseded') THEN
    RAISE EXCEPTION 'Active ledger mappings can only be superseded';
  END IF;
  IF OLD.status = 'superseded' AND NEW.status <> 'superseded' THEN
    RAISE EXCEPTION 'Superseded ledger mappings cannot be reactivated';
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS ledger_mappings_immutable ON ledger_mappings;
CREATE TRIGGER ledger_mappings_immutable
  BEFORE UPDATE OR DELETE ON ledger_mappings
  FOR EACH ROW EXECUTE FUNCTION app.prevent_ledger_mapping_rewrite();
