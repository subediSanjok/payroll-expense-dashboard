CREATE TABLE IF NOT EXISTS payment_adapters (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT COALESCE(NULLIF(current_setting('app.workspace_id', true), ''), 'WS-DEFAULT')
    REFERENCES workspaces(id) ON DELETE CASCADE,
  jurisdiction_code CHAR(2) NOT NULL CHECK (jurisdiction_code ~ '^[A-Z]{2}$'),
  provider_code TEXT NOT NULL CHECK (provider_code IN (
    'SANDBOX', 'BANK_APPROVED_FILE', 'NCHL_CORPORATEPAY', 'NCHL_NPI'
  )),
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 160),
  mode TEXT NOT NULL DEFAULT 'sandbox' CHECK (mode IN ('sandbox', 'disabled', 'approved')),
  format_code TEXT,
  configuration JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(configuration) = 'object'),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'reviewed', 'approved', 'disabled')),
  approved_by_user_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
  approved_at TIMESTAMPTZ,
  created_by_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (approved_by_user_id IS NULL OR approved_at IS NOT NULL),
  CHECK (mode <> 'approved' OR status = 'approved'),
  UNIQUE (workspace_id, jurisdiction_code, provider_code),
  UNIQUE (workspace_id, id)
);

CREATE TABLE IF NOT EXISTS payroll_payment_files (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT COALESCE(NULLIF(current_setting('app.workspace_id', true), ''), 'WS-DEFAULT')
    REFERENCES workspaces(id) ON DELETE CASCADE,
  payroll_batch_id TEXT NOT NULL,
  adapter_id TEXT NOT NULL,
  format_code TEXT NOT NULL,
  file_name TEXT NOT NULL,
  content_type TEXT NOT NULL,
  content_sha256 CHAR(64) NOT NULL CHECK (content_sha256 ~ '^[a-f0-9]{64}$'),
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'generated', 'submitted', 'acknowledged', 'reconciled', 'rejected', 'void')),
  generated_by_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  submitted_at TIMESTAMPTZ,
  acknowledged_at TIMESTAMPTZ,
  reconciled_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (workspace_id, payroll_batch_id)
    REFERENCES payroll_batches(workspace_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (workspace_id, adapter_id)
    REFERENCES payment_adapters(workspace_id, id) ON DELETE RESTRICT,
  UNIQUE (workspace_id, payroll_batch_id, file_name),
  UNIQUE (workspace_id, id)
);

CREATE TABLE IF NOT EXISTS payroll_payment_reconciliation (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT COALESCE(NULLIF(current_setting('app.workspace_id', true), ''), 'WS-DEFAULT')
    REFERENCES workspaces(id) ON DELETE CASCADE,
  payment_file_id TEXT NOT NULL,
  payment_ledger_id TEXT,
  provider_reference TEXT,
  employee_id TEXT,
  amount NUMERIC(18, 4) NOT NULL CHECK (amount >= 0),
  currency_code CHAR(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
  provider_status TEXT NOT NULL,
  provider_message TEXT,
  reconciled_amount NUMERIC(18, 4) CHECK (reconciled_amount >= 0),
  imported_by_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  reconciled_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (workspace_id, payment_file_id)
    REFERENCES payroll_payment_files(workspace_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (workspace_id, payment_ledger_id)
    REFERENCES payroll_payment_ledger(workspace_id, id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS payroll_payment_files_batch_idx
  ON payroll_payment_files (workspace_id, payroll_batch_id, created_at DESC);
CREATE INDEX IF NOT EXISTS payroll_payment_reconciliation_file_idx
  ON payroll_payment_reconciliation (workspace_id, payment_file_id);

DO $$
DECLARE
  table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'payment_adapters', 'payroll_payment_files', 'payroll_payment_reconciliation'
  ] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS audit_%I_changes ON %I', table_name, table_name);
    EXECUTE format(
      'CREATE TRIGGER audit_%I_changes AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION app.capture_audit_event()',
      table_name, table_name
    );
  END LOOP;
END
$$;

ALTER TABLE payment_adapters ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment_adapters FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_scope ON payment_adapters
  USING (workspace_id = NULLIF(current_setting('app.workspace_id', true), '')
    AND current_setting('app.role', true) IN ('owner', 'admin', 'finance'))
  WITH CHECK (workspace_id = NULLIF(current_setting('app.workspace_id', true), '')
    AND current_setting('app.role', true) IN ('owner', 'admin', 'finance'));

ALTER TABLE payroll_payment_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE payroll_payment_files FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_scope ON payroll_payment_files
  USING (workspace_id = NULLIF(current_setting('app.workspace_id', true), '')
    AND EXISTS (
      SELECT 1 FROM payroll_batches batch
      WHERE batch.workspace_id = payroll_payment_files.workspace_id
        AND batch.id = payroll_payment_files.payroll_batch_id
        AND app.tenant_record_allowed(batch.workspace_id, batch.legal_entity_id, NULL)
    ))
  WITH CHECK (workspace_id = NULLIF(current_setting('app.workspace_id', true), '')
    AND current_setting('app.role', true) IN ('owner', 'admin', 'finance'));

ALTER TABLE payroll_payment_reconciliation ENABLE ROW LEVEL SECURITY;
ALTER TABLE payroll_payment_reconciliation FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_scope ON payroll_payment_reconciliation
  USING (workspace_id = NULLIF(current_setting('app.workspace_id', true), '')
    AND EXISTS (
      SELECT 1 FROM payroll_payment_files file
      JOIN payroll_batches batch ON batch.workspace_id = file.workspace_id AND batch.id = file.payroll_batch_id
      WHERE file.workspace_id = payroll_payment_reconciliation.workspace_id
        AND file.id = payroll_payment_reconciliation.payment_file_id
        AND app.tenant_record_allowed(batch.workspace_id, batch.legal_entity_id, NULL)
    ))
  WITH CHECK (workspace_id = NULLIF(current_setting('app.workspace_id', true), '')
    AND current_setting('app.role', true) IN ('owner', 'admin', 'finance'));
