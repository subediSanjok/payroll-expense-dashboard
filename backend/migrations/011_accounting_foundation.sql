CREATE TABLE IF NOT EXISTS accounting_connector_agents (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT COALESCE(NULLIF(current_setting('app.workspace_id', true), ''), 'WS-DEFAULT')
    REFERENCES workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  credential_hash TEXT NOT NULL UNIQUE,
  created_by_user_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
  last_seen_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id)
);

CREATE TABLE IF NOT EXISTS accounting_companies (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT COALESCE(NULLIF(current_setting('app.workspace_id', true), ''), 'WS-DEFAULT')
    REFERENCES workspaces(id) ON DELETE CASCADE,
  legal_entity_id TEXT NOT NULL,
  tally_company_name TEXT NOT NULL CHECK (length(trim(tally_company_name)) > 0),
  external_company_id TEXT,
  currency_code CHAR(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
  identity_status TEXT NOT NULL DEFAULT 'unverified'
    CHECK (identity_status IN ('unverified', 'verified', 'disabled')),
  created_by_user_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id),
  UNIQUE (workspace_id, id, legal_entity_id),
  FOREIGN KEY (workspace_id, legal_entity_id)
    REFERENCES legal_entities(workspace_id, id) ON DELETE RESTRICT
);

CREATE UNIQUE INDEX IF NOT EXISTS accounting_companies_entity_name_unique
  ON accounting_companies (workspace_id, legal_entity_id, lower(tally_company_name));
CREATE UNIQUE INDEX IF NOT EXISTS accounting_companies_external_id_unique
  ON accounting_companies (workspace_id, external_company_id)
  WHERE external_company_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS accounting_ledgers (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT COALESCE(NULLIF(current_setting('app.workspace_id', true), ''), 'WS-DEFAULT')
    REFERENCES workspaces(id) ON DELETE CASCADE,
  accounting_company_id TEXT NOT NULL,
  legal_entity_id TEXT NOT NULL,
  tally_guid TEXT,
  ledger_name TEXT NOT NULL CHECK (length(trim(ledger_name)) > 0),
  parent_group TEXT,
  verification_status TEXT NOT NULL DEFAULT 'unverified'
    CHECK (verification_status IN ('unverified', 'verified', 'inactive')),
  imported_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id),
  UNIQUE (workspace_id, id, accounting_company_id, legal_entity_id),
  FOREIGN KEY (workspace_id, accounting_company_id, legal_entity_id)
    REFERENCES accounting_companies(workspace_id, id, legal_entity_id) ON DELETE RESTRICT
);

CREATE UNIQUE INDEX IF NOT EXISTS accounting_ledgers_company_guid_unique
  ON accounting_ledgers (workspace_id, accounting_company_id, tally_guid)
  WHERE tally_guid IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS accounting_ledgers_company_name_unique
  ON accounting_ledgers (workspace_id, accounting_company_id, lower(ledger_name));

CREATE TABLE IF NOT EXISTS cost_centres (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT COALESCE(NULLIF(current_setting('app.workspace_id', true), ''), 'WS-DEFAULT')
    REFERENCES workspaces(id) ON DELETE CASCADE,
  legal_entity_id TEXT NOT NULL,
  department_id TEXT,
  code TEXT NOT NULL CHECK (length(trim(code)) > 0),
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_by_user_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id),
  UNIQUE (workspace_id, id, legal_entity_id),
  FOREIGN KEY (workspace_id, legal_entity_id)
    REFERENCES legal_entities(workspace_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (workspace_id, department_id)
    REFERENCES departments(workspace_id, id) ON DELETE RESTRICT
);

CREATE UNIQUE INDEX IF NOT EXISTS cost_centres_entity_code_unique
  ON cost_centres (workspace_id, legal_entity_id, lower(code));

CREATE TABLE IF NOT EXISTS ledger_mappings (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT COALESCE(NULLIF(current_setting('app.workspace_id', true), ''), 'WS-DEFAULT')
    REFERENCES workspaces(id) ON DELETE CASCADE,
  accounting_company_id TEXT NOT NULL,
  legal_entity_id TEXT NOT NULL,
  source_code TEXT NOT NULL CHECK (length(trim(source_code)) > 0),
  accounting_ledger_id TEXT NOT NULL,
  department_id TEXT,
  cost_centre_id TEXT,
  mapping_version INTEGER NOT NULL CHECK (mapping_version > 0),
  effective_from DATE NOT NULL,
  effective_to DATE,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'superseded', 'inactive')),
  created_by_user_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (effective_to IS NULL OR effective_to >= effective_from),
  UNIQUE (workspace_id, id),
  FOREIGN KEY (workspace_id, accounting_company_id, legal_entity_id)
    REFERENCES accounting_companies(workspace_id, id, legal_entity_id) ON DELETE RESTRICT,
  FOREIGN KEY (workspace_id, accounting_ledger_id, accounting_company_id, legal_entity_id)
    REFERENCES accounting_ledgers(workspace_id, id, accounting_company_id, legal_entity_id) ON DELETE RESTRICT,
  FOREIGN KEY (workspace_id, department_id)
    REFERENCES departments(workspace_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (workspace_id, cost_centre_id, legal_entity_id)
    REFERENCES cost_centres(workspace_id, id, legal_entity_id) ON DELETE RESTRICT
);

CREATE UNIQUE INDEX IF NOT EXISTS ledger_mappings_active_scope_unique
  ON ledger_mappings (
    workspace_id, accounting_company_id, source_code,
    COALESCE(department_id, ''), COALESCE(cost_centre_id, '')
  )
  WHERE status = 'active';
CREATE UNIQUE INDEX IF NOT EXISTS ledger_mappings_version_scope_unique
  ON ledger_mappings (
    workspace_id, accounting_company_id, source_code,
    COALESCE(department_id, ''), COALESCE(cost_centre_id, ''), mapping_version
  );

CREATE TABLE IF NOT EXISTS accounting_periods (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT COALESCE(NULLIF(current_setting('app.workspace_id', true), ''), 'WS-DEFAULT')
    REFERENCES workspaces(id) ON DELETE CASCADE,
  legal_entity_id TEXT NOT NULL,
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'locked')),
  created_by_user_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
  locked_by_user_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
  locked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (end_date >= start_date),
  CHECK ((status = 'open' AND locked_at IS NULL AND locked_by_user_id IS NULL)
      OR (status = 'locked' AND locked_at IS NOT NULL AND locked_by_user_id IS NOT NULL)),
  UNIQUE (workspace_id, id),
  UNIQUE (workspace_id, id, legal_entity_id),
  UNIQUE (workspace_id, legal_entity_id, start_date, end_date),
  FOREIGN KEY (workspace_id, legal_entity_id)
    REFERENCES legal_entities(workspace_id, id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS accounting_vouchers (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT COALESCE(NULLIF(current_setting('app.workspace_id', true), ''), 'WS-DEFAULT')
    REFERENCES workspaces(id) ON DELETE CASCADE,
  accounting_company_id TEXT NOT NULL,
  legal_entity_id TEXT NOT NULL,
  accounting_period_id TEXT NOT NULL,
  voucher_type TEXT NOT NULL CHECK (voucher_type IN ('journal', 'payment', 'reversal')),
  source_type TEXT NOT NULL CHECK (source_type IN ('payroll', 'expense', 'payment', 'manual')),
  source_record_id TEXT,
  source_event_version INTEGER NOT NULL DEFAULT 1 CHECK (source_event_version > 0),
  accounting_date DATE NOT NULL,
  currency_code CHAR(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
  idempotency_key TEXT NOT NULL CHECK (length(trim(idempotency_key)) > 0),
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'pending_review', 'approved', 'queued', 'posting', 'posted', 'failed', 'reconciliation_required', 'reversed')),
  debit_total NUMERIC(18, 4) NOT NULL DEFAULT 0 CHECK (debit_total >= 0),
  credit_total NUMERIC(18, 4) NOT NULL DEFAULT 0 CHECK (credit_total >= 0),
  created_by_user_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
  approved_by_user_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
  approved_at TIMESTAMPTZ,
  tally_reference TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id),
  UNIQUE (workspace_id, idempotency_key),
  FOREIGN KEY (workspace_id, accounting_company_id, legal_entity_id)
    REFERENCES accounting_companies(workspace_id, id, legal_entity_id) ON DELETE RESTRICT,
  FOREIGN KEY (workspace_id, accounting_period_id, legal_entity_id)
    REFERENCES accounting_periods(workspace_id, id, legal_entity_id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS voucher_lines (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  accounting_voucher_id TEXT NOT NULL,
  accounting_company_id TEXT NOT NULL,
  legal_entity_id TEXT NOT NULL,
  line_number INTEGER NOT NULL CHECK (line_number > 0),
  accounting_ledger_id TEXT NOT NULL,
  department_id TEXT,
  cost_centre_id TEXT,
  description TEXT NOT NULL CHECK (length(trim(description)) > 0),
  transaction_currency_code CHAR(3) NOT NULL CHECK (transaction_currency_code ~ '^[A-Z]{3}$'),
  transaction_amount NUMERIC(18, 4) NOT NULL CHECK (transaction_amount >= 0),
  exchange_rate NUMERIC(24, 12) NOT NULL CHECK (exchange_rate > 0),
  debit_amount NUMERIC(18, 4) NOT NULL DEFAULT 0 CHECK (debit_amount >= 0),
  credit_amount NUMERIC(18, 4) NOT NULL DEFAULT 0 CHECK (credit_amount >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((debit_amount > 0 AND credit_amount = 0) OR (credit_amount > 0 AND debit_amount = 0)),
  UNIQUE (workspace_id, id),
  UNIQUE (workspace_id, accounting_voucher_id, line_number),
  FOREIGN KEY (workspace_id, accounting_voucher_id)
    REFERENCES accounting_vouchers(workspace_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (workspace_id, accounting_ledger_id, accounting_company_id, legal_entity_id)
    REFERENCES accounting_ledgers(workspace_id, id, accounting_company_id, legal_entity_id) ON DELETE RESTRICT,
  FOREIGN KEY (workspace_id, cost_centre_id, legal_entity_id)
    REFERENCES cost_centres(workspace_id, id, legal_entity_id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS tally_connections (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT COALESCE(NULLIF(current_setting('app.workspace_id', true), ''), 'WS-DEFAULT')
    REFERENCES workspaces(id) ON DELETE CASCADE,
  accounting_company_id TEXT NOT NULL,
  legal_entity_id TEXT NOT NULL,
  connector_agent_id TEXT,
  protocol TEXT NOT NULL DEFAULT 'xml_http' CHECK (protocol = 'xml_http'),
  status TEXT NOT NULL DEFAULT 'unconfigured'
    CHECK (status IN ('unconfigured', 'disconnected', 'healthy', 'offline', 'revoked')),
  verified_tally_version TEXT,
  last_health_check_at TIMESTAMPTZ,
  created_by_user_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id),
  UNIQUE (workspace_id, accounting_company_id),
  FOREIGN KEY (workspace_id, accounting_company_id, legal_entity_id)
    REFERENCES accounting_companies(workspace_id, id, legal_entity_id) ON DELETE RESTRICT,
  FOREIGN KEY (workspace_id, connector_agent_id)
    REFERENCES accounting_connector_agents(workspace_id, id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS tally_sync_queue (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  accounting_company_id TEXT NOT NULL,
  legal_entity_id TEXT NOT NULL,
  accounting_voucher_id TEXT,
  connection_id TEXT NOT NULL,
  job_type TEXT NOT NULL CHECK (job_type IN ('ledger_import', 'voucher_post', 'voucher_verify')),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'claimed', 'succeeded', 'failed', 'ambiguous', 'cancelled')),
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  next_attempt_at TIMESTAMPTZ,
  claimed_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  idempotency_key TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id),
  UNIQUE (workspace_id, idempotency_key),
  FOREIGN KEY (workspace_id, accounting_company_id, legal_entity_id)
    REFERENCES accounting_companies(workspace_id, id, legal_entity_id) ON DELETE RESTRICT,
  FOREIGN KEY (workspace_id, accounting_voucher_id)
    REFERENCES accounting_vouchers(workspace_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (workspace_id, connection_id)
    REFERENCES tally_connections(workspace_id, id) ON DELETE RESTRICT
);

CREATE UNIQUE INDEX IF NOT EXISTS tally_sync_queue_voucher_job_unique
  ON tally_sync_queue (workspace_id, accounting_voucher_id, job_type)
  WHERE accounting_voucher_id IS NOT NULL AND job_type = 'voucher_post';
CREATE INDEX IF NOT EXISTS tally_sync_queue_pending_idx
  ON tally_sync_queue (workspace_id, status, next_attempt_at, created_at);

CREATE TABLE IF NOT EXISTS tally_sync_logs (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  accounting_company_id TEXT NOT NULL,
  legal_entity_id TEXT NOT NULL,
  queue_item_id TEXT NOT NULL,
  event_type TEXT NOT NULL CHECK (length(trim(event_type)) > 0),
  request_sha256 CHAR(64),
  response_status TEXT,
  safe_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id),
  FOREIGN KEY (workspace_id, accounting_company_id, legal_entity_id)
    REFERENCES accounting_companies(workspace_id, id, legal_entity_id) ON DELETE RESTRICT,
  FOREIGN KEY (workspace_id, queue_item_id)
    REFERENCES tally_sync_queue(workspace_id, id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS accounting_reconciliations (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT COALESCE(NULLIF(current_setting('app.workspace_id', true), ''), 'WS-DEFAULT')
    REFERENCES workspaces(id) ON DELETE CASCADE,
  accounting_company_id TEXT NOT NULL,
  legal_entity_id TEXT NOT NULL,
  period_start DATE NOT NULL,
  period_end DATE NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'investigating', 'resolved', 'closed')),
  created_by_user_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (period_end >= period_start),
  UNIQUE (workspace_id, id),
  FOREIGN KEY (workspace_id, accounting_company_id, legal_entity_id)
    REFERENCES accounting_companies(workspace_id, id, legal_entity_id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS accounting_reconciliation_items (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  accounting_reconciliation_id TEXT NOT NULL,
  accounting_company_id TEXT NOT NULL,
  legal_entity_id TEXT NOT NULL,
  accounting_voucher_id TEXT,
  tally_reference TEXT,
  result_type TEXT NOT NULL
    CHECK (result_type IN ('matched', 'missing_in_tally', 'missing_in_globalpay', 'duplicate', 'amount_mismatch', 'date_mismatch', 'failed_posting')),
  resolution_status TEXT NOT NULL DEFAULT 'open' CHECK (resolution_status IN ('open', 'investigating', 'resolved')),
  resolution_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at TIMESTAMPTZ,
  resolved_by_user_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
  UNIQUE (workspace_id, id),
  FOREIGN KEY (workspace_id, accounting_reconciliation_id)
    REFERENCES accounting_reconciliations(workspace_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (workspace_id, accounting_company_id, legal_entity_id)
    REFERENCES accounting_companies(workspace_id, id, legal_entity_id) ON DELETE RESTRICT,
  FOREIGN KEY (workspace_id, accounting_voucher_id)
    REFERENCES accounting_vouchers(workspace_id, id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS accounting_companies_entity_idx
  ON accounting_companies (workspace_id, legal_entity_id);
CREATE INDEX IF NOT EXISTS accounting_ledgers_company_idx
  ON accounting_ledgers (workspace_id, accounting_company_id, ledger_name);
CREATE INDEX IF NOT EXISTS ledger_mappings_company_active_idx
  ON ledger_mappings (workspace_id, accounting_company_id, status, source_code);
CREATE INDEX IF NOT EXISTS accounting_periods_entity_dates_idx
  ON accounting_periods (workspace_id, legal_entity_id, start_date, end_date);
CREATE INDEX IF NOT EXISTS accounting_vouchers_company_date_idx
  ON accounting_vouchers (workspace_id, accounting_company_id, accounting_date DESC);
CREATE INDEX IF NOT EXISTS accounting_reconciliations_company_period_idx
  ON accounting_reconciliations (workspace_id, accounting_company_id, period_start, period_end);

ALTER TABLE accounting_connector_agents ENABLE ROW LEVEL SECURITY;
ALTER TABLE accounting_connector_agents FORCE ROW LEVEL SECURITY;
CREATE POLICY accounting_connector_agents_scope ON accounting_connector_agents
  USING (workspace_id = NULLIF(current_setting('app.workspace_id', true), '')
    AND current_setting('app.role', true) IN ('owner', 'admin', 'finance', 'approver', 'auditor'))
  WITH CHECK (workspace_id = NULLIF(current_setting('app.workspace_id', true), '')
    AND current_setting('app.role', true) IN ('owner', 'admin'));

DO $$
DECLARE
  table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'accounting_companies', 'accounting_ledgers', 'cost_centres', 'ledger_mappings',
    'accounting_periods', 'accounting_vouchers', 'voucher_lines', 'tally_connections',
    'tally_sync_queue', 'tally_sync_logs', 'accounting_reconciliations',
    'accounting_reconciliation_items', 'accounting_connector_agents'
  ] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS audit_%I_changes ON %I', table_name, table_name);
    EXECUTE format(
      'CREATE TRIGGER audit_%I_changes AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION app.capture_audit_event()',
      table_name, table_name
    );
  END LOOP;
END
$$;

DO $$
DECLARE
  table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'accounting_companies', 'accounting_ledgers', 'cost_centres', 'ledger_mappings',
    'accounting_periods', 'accounting_vouchers', 'voucher_lines', 'tally_connections',
    'tally_sync_queue', 'tally_sync_logs', 'accounting_reconciliations',
    'accounting_reconciliation_items'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', table_name);
    EXECUTE format(
      'CREATE POLICY accounting_workspace_scope ON %I
       USING (
         workspace_id = NULLIF(current_setting(''app.workspace_id'', true), '''')
         AND app.entity_allowed(legal_entity_id)
       )
       WITH CHECK (
         workspace_id = NULLIF(current_setting(''app.workspace_id'', true), '''')
         AND current_setting(''app.role'', true) IN (''owner'', ''admin'', ''finance'')
         AND app.entity_allowed(legal_entity_id)
       )',
      table_name
    );
  END LOOP;
END
$$;
