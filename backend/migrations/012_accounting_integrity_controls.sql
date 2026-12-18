DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'accounting_vouchers_workspace_company_entity_unique'
      AND conrelid = 'accounting_vouchers'::regclass
  ) THEN
    ALTER TABLE accounting_vouchers
      ADD CONSTRAINT accounting_vouchers_workspace_company_entity_unique
      UNIQUE (workspace_id, id, accounting_company_id, legal_entity_id);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'tally_connections_workspace_company_entity_unique'
      AND conrelid = 'tally_connections'::regclass
  ) THEN
    ALTER TABLE tally_connections
      ADD CONSTRAINT tally_connections_workspace_company_entity_unique
      UNIQUE (workspace_id, id, accounting_company_id, legal_entity_id);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'tally_sync_queue_workspace_company_entity_unique'
      AND conrelid = 'tally_sync_queue'::regclass
  ) THEN
    ALTER TABLE tally_sync_queue
      ADD CONSTRAINT tally_sync_queue_workspace_company_entity_unique
      UNIQUE (workspace_id, id, accounting_company_id, legal_entity_id);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'accounting_reconciliations_workspace_company_entity_unique'
      AND conrelid = 'accounting_reconciliations'::regclass
  ) THEN
    ALTER TABLE accounting_reconciliations
      ADD CONSTRAINT accounting_reconciliations_workspace_company_entity_unique
      UNIQUE (workspace_id, id, accounting_company_id, legal_entity_id);
  END IF;
END
$$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'voucher_lines_same_voucher_company'
      AND conrelid = 'voucher_lines'::regclass
  ) THEN
    ALTER TABLE voucher_lines
      ADD CONSTRAINT voucher_lines_same_voucher_company
      FOREIGN KEY (workspace_id, accounting_voucher_id, accounting_company_id, legal_entity_id)
      REFERENCES accounting_vouchers(workspace_id, id, accounting_company_id, legal_entity_id)
      ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'tally_sync_queue_same_voucher_company'
      AND conrelid = 'tally_sync_queue'::regclass
  ) THEN
    ALTER TABLE tally_sync_queue
      ADD CONSTRAINT tally_sync_queue_same_voucher_company
      FOREIGN KEY (workspace_id, accounting_voucher_id, accounting_company_id, legal_entity_id)
      REFERENCES accounting_vouchers(workspace_id, id, accounting_company_id, legal_entity_id)
      ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'tally_sync_queue_same_connection_company'
      AND conrelid = 'tally_sync_queue'::regclass
  ) THEN
    ALTER TABLE tally_sync_queue
      ADD CONSTRAINT tally_sync_queue_same_connection_company
      FOREIGN KEY (workspace_id, connection_id, accounting_company_id, legal_entity_id)
      REFERENCES tally_connections(workspace_id, id, accounting_company_id, legal_entity_id)
      ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'tally_sync_logs_same_queue_company'
      AND conrelid = 'tally_sync_logs'::regclass
  ) THEN
    ALTER TABLE tally_sync_logs
      ADD CONSTRAINT tally_sync_logs_same_queue_company
      FOREIGN KEY (workspace_id, queue_item_id, accounting_company_id, legal_entity_id)
      REFERENCES tally_sync_queue(workspace_id, id, accounting_company_id, legal_entity_id)
      ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'reconciliation_items_same_voucher_company'
      AND conrelid = 'accounting_reconciliation_items'::regclass
  ) THEN
    ALTER TABLE accounting_reconciliation_items
      ADD CONSTRAINT reconciliation_items_same_voucher_company
      FOREIGN KEY (workspace_id, accounting_voucher_id, accounting_company_id, legal_entity_id)
      REFERENCES accounting_vouchers(workspace_id, id, accounting_company_id, legal_entity_id)
      ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'reconciliation_items_same_reconciliation_company'
      AND conrelid = 'accounting_reconciliation_items'::regclass
  ) THEN
    ALTER TABLE accounting_reconciliation_items
      ADD CONSTRAINT reconciliation_items_same_reconciliation_company
      FOREIGN KEY (workspace_id, accounting_reconciliation_id, accounting_company_id, legal_entity_id)
      REFERENCES accounting_reconciliations(workspace_id, id, accounting_company_id, legal_entity_id)
      ON DELETE RESTRICT;
  END IF;
END
$$;

CREATE OR REPLACE FUNCTION app.prevent_accounting_sync_log_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Accounting synchronization logs are append-only';
END
$$;

DROP TRIGGER IF EXISTS tally_sync_logs_append_only ON tally_sync_logs;
CREATE TRIGGER tally_sync_logs_append_only
  BEFORE UPDATE OR DELETE ON tally_sync_logs
  FOR EACH ROW EXECUTE FUNCTION app.prevent_accounting_sync_log_mutation();

CREATE OR REPLACE FUNCTION app.prevent_ledger_mapping_rewrite()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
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
  BEFORE UPDATE ON ledger_mappings
  FOR EACH ROW EXECUTE FUNCTION app.prevent_ledger_mapping_rewrite();
