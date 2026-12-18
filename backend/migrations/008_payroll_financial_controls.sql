CREATE TABLE IF NOT EXISTS payroll_approval_limits (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT COALESCE(NULLIF(current_setting('app.workspace_id', true), ''), 'WS-DEFAULT')
    REFERENCES workspaces(id) ON DELETE CASCADE,
  legal_entity_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'finance', 'approver')),
  max_approval_amount NUMERIC(18, 4) NOT NULL CHECK (max_approval_amount >= 0),
  currency_code CHAR(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
  effective_from DATE NOT NULL,
  effective_to DATE,
  created_by_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (effective_to IS NULL OR effective_to >= effective_from),
  FOREIGN KEY (workspace_id, legal_entity_id)
    REFERENCES legal_entities(workspace_id, id) ON DELETE RESTRICT,
  UNIQUE (workspace_id, legal_entity_id, role, effective_from)
);

CREATE TABLE IF NOT EXISTS employee_bank_accounts (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT COALESCE(NULLIF(current_setting('app.workspace_id', true), ''), 'WS-DEFAULT')
    REFERENCES workspaces(id) ON DELETE CASCADE,
  employee_id TEXT NOT NULL,
  legal_entity_id TEXT NOT NULL,
  bank_name TEXT NOT NULL CHECK (length(trim(bank_name)) BETWEEN 1 AND 160),
  account_name TEXT NOT NULL CHECK (length(trim(account_name)) BETWEEN 1 AND 160),
  account_number_ciphertext TEXT NOT NULL,
  account_number_iv TEXT NOT NULL,
  account_number_auth_tag TEXT NOT NULL,
  account_number_last4 CHAR(4) NOT NULL CHECK (account_number_last4 ~ '^[0-9]{4}$'),
  verification_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (verification_status IN ('pending', 'verified', 'rejected', 'disabled')),
  verification_required_at TIMESTAMPTZ,
  verified_by_user_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
  verified_at TIMESTAMPTZ,
  change_request_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (workspace_id, employee_id)
    REFERENCES employees(workspace_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (workspace_id, legal_entity_id)
    REFERENCES legal_entities(workspace_id, id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS payroll_batches (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT COALESCE(NULLIF(current_setting('app.workspace_id', true), ''), 'WS-DEFAULT')
    REFERENCES workspaces(id) ON DELETE CASCADE,
  payroll_period_id TEXT NOT NULL,
  legal_entity_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'prepared', 'locked', 'pending_approval', 'approved', 'rejected', 'paid', 'cancelled')),
  content_hash CHAR(64),
  total_amount NUMERIC(18, 4) NOT NULL CHECK (total_amount >= 0),
  currency_code CHAR(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
  prepared_by_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  submitted_by_user_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
  approver_user_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
  prepared_at TIMESTAMPTZ,
  locked_at TIMESTAMPTZ,
  submitted_at TIMESTAMPTZ,
  approved_at TIMESTAMPTZ,
  rejected_at TIMESTAMPTZ,
  rejection_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, payroll_period_id),
  UNIQUE (workspace_id, id),
  FOREIGN KEY (workspace_id, payroll_period_id)
    REFERENCES payroll_periods(workspace_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (workspace_id, legal_entity_id)
    REFERENCES legal_entities(workspace_id, id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS payroll_batch_status_history (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT COALESCE(NULLIF(current_setting('app.workspace_id', true), ''), 'WS-DEFAULT')
    REFERENCES workspaces(id) ON DELETE CASCADE,
  payroll_batch_id TEXT NOT NULL,
  from_status TEXT,
  to_status TEXT NOT NULL,
  actor_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  comment TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (workspace_id, payroll_batch_id)
    REFERENCES payroll_batches(workspace_id, id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS payroll_payment_ledger (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT COALESCE(NULLIF(current_setting('app.workspace_id', true), ''), 'WS-DEFAULT')
    REFERENCES workspaces(id) ON DELETE CASCADE,
  payroll_batch_id TEXT NOT NULL,
  payroll_item_id TEXT NOT NULL,
  employee_id TEXT,
  bank_account_id TEXT,
  amount NUMERIC(18, 4) NOT NULL CHECK (amount >= 0),
  currency_code CHAR(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
  duplicate_fingerprint CHAR(64) NOT NULL CHECK (duplicate_fingerprint ~ '^[a-f0-9]{64}$'),
  status TEXT NOT NULL DEFAULT 'created'
    CHECK (status IN ('created', 'submitted', 'accepted', 'processing', 'paid', 'failed', 'returned', 'cancelled')),
  provider_reference TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (workspace_id, payroll_batch_id)
    REFERENCES payroll_batches(workspace_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (workspace_id, payroll_item_id)
    REFERENCES payroll_items(workspace_id, id) ON DELETE RESTRICT,
  UNIQUE (workspace_id, duplicate_fingerprint),
  UNIQUE (workspace_id, id)
);

CREATE TABLE IF NOT EXISTS payroll_payment_status_history (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT COALESCE(NULLIF(current_setting('app.workspace_id', true), ''), 'WS-DEFAULT')
    REFERENCES workspaces(id) ON DELETE CASCADE,
  payment_ledger_id TEXT NOT NULL,
  from_status TEXT,
  to_status TEXT NOT NULL,
  provider_status TEXT,
  provider_message TEXT,
  actor_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (workspace_id, payment_ledger_id)
    REFERENCES payroll_payment_ledger(workspace_id, id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS payroll_batches_status_idx
  ON payroll_batches (workspace_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS payroll_payment_ledger_batch_idx
  ON payroll_payment_ledger (workspace_id, payroll_batch_id);
CREATE INDEX IF NOT EXISTS employee_bank_accounts_employee_idx
  ON employee_bank_accounts (workspace_id, employee_id);

CREATE OR REPLACE FUNCTION app.enforce_payroll_batch_immutability()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND OLD.status IN ('approved', 'paid') THEN
    RAISE EXCEPTION 'Approved or paid payroll batches are immutable';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status IN ('approved', 'paid') THEN
    RAISE EXCEPTION 'Approved or paid payroll batches cannot be silently changed';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status = 'locked' AND NEW.status NOT IN ('pending_approval', 'cancelled') THEN
    RAISE EXCEPTION 'Locked payroll batches can only be submitted or cancelled';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.approver_user_id = OLD.prepared_by_user_id THEN
    RAISE EXCEPTION 'A payroll preparer cannot approve their own batch';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.approver_user_id IS NOT NULL
    AND NEW.approver_user_id = NEW.submitted_by_user_id THEN
    RAISE EXCEPTION 'A payroll submitter cannot approve their own batch';
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS enforce_payroll_batch_immutability ON payroll_batches;
CREATE TRIGGER enforce_payroll_batch_immutability
  BEFORE UPDATE OR DELETE ON payroll_batches
  FOR EACH ROW EXECUTE FUNCTION app.enforce_payroll_batch_immutability();

DO $$
DECLARE
  table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'payroll_approval_limits', 'employee_bank_accounts', 'payroll_batches',
    'payroll_batch_status_history', 'payroll_payment_ledger', 'payroll_payment_status_history'
  ] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS audit_%I_changes ON %I', table_name, table_name);
    EXECUTE format(
      'CREATE TRIGGER audit_%I_changes AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION app.capture_audit_event()',
      table_name, table_name
    );
  END LOOP;
END
$$;

ALTER TABLE payroll_approval_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE payroll_approval_limits FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_scope ON payroll_approval_limits
  USING (app.tenant_record_allowed(workspace_id, legal_entity_id, NULL))
  WITH CHECK (workspace_id = NULLIF(current_setting('app.workspace_id', true), '')
    AND current_setting('app.role', true) IN ('owner', 'admin'));

ALTER TABLE employee_bank_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE employee_bank_accounts FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_scope ON employee_bank_accounts
  USING (app.tenant_record_allowed(workspace_id, legal_entity_id, employee_id))
  WITH CHECK (workspace_id = NULLIF(current_setting('app.workspace_id', true), '')
    AND current_setting('app.role', true) IN ('owner', 'admin', 'finance'));

ALTER TABLE payroll_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE payroll_batches FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_scope ON payroll_batches
  USING (app.tenant_record_allowed(workspace_id, legal_entity_id, NULL))
  WITH CHECK (workspace_id = NULLIF(current_setting('app.workspace_id', true), '')
    AND current_setting('app.role', true) IN ('owner', 'admin', 'finance', 'approver'));

ALTER TABLE payroll_batch_status_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE payroll_batch_status_history FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_scope ON payroll_batch_status_history
  USING (workspace_id = NULLIF(current_setting('app.workspace_id', true), '')
    AND EXISTS (
      SELECT 1 FROM payroll_batches batch
      WHERE batch.workspace_id = payroll_batch_status_history.workspace_id
        AND batch.id = payroll_batch_status_history.payroll_batch_id
        AND app.tenant_record_allowed(batch.workspace_id, batch.legal_entity_id, NULL)
    ))
  WITH CHECK (workspace_id = NULLIF(current_setting('app.workspace_id', true), '')
    AND current_setting('app.role', true) IN ('owner', 'admin', 'finance', 'approver'));

ALTER TABLE payroll_payment_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE payroll_payment_ledger FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_scope ON payroll_payment_ledger
  USING (workspace_id = NULLIF(current_setting('app.workspace_id', true), '')
    AND EXISTS (
      SELECT 1 FROM payroll_batches batch
      WHERE batch.workspace_id = payroll_payment_ledger.workspace_id
        AND batch.id = payroll_payment_ledger.payroll_batch_id
        AND app.tenant_record_allowed(batch.workspace_id, batch.legal_entity_id, NULL)
    ))
  WITH CHECK (workspace_id = NULLIF(current_setting('app.workspace_id', true), '')
    AND current_setting('app.role', true) IN ('owner', 'admin', 'finance', 'approver'));

ALTER TABLE payroll_payment_status_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE payroll_payment_status_history FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_scope ON payroll_payment_status_history
  USING (workspace_id = NULLIF(current_setting('app.workspace_id', true), '')
    AND EXISTS (
      SELECT 1 FROM payroll_payment_ledger payment
      WHERE payment.workspace_id = payroll_payment_status_history.workspace_id
        AND payment.id = payroll_payment_status_history.payment_ledger_id
        AND EXISTS (
          SELECT 1 FROM payroll_batches batch
          WHERE batch.workspace_id = payment.workspace_id
            AND batch.id = payment.payroll_batch_id
            AND app.tenant_record_allowed(batch.workspace_id, batch.legal_entity_id, NULL)
        )
    ))
  WITH CHECK (workspace_id = NULLIF(current_setting('app.workspace_id', true), '')
    AND current_setting('app.role', true) IN ('owner', 'admin', 'finance', 'approver'));
