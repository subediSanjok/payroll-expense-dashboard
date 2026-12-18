CREATE TABLE IF NOT EXISTS accounting_account_groups (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT COALESCE(NULLIF(current_setting('app.workspace_id', true), ''), 'WS-DEFAULT')
    REFERENCES workspaces(id) ON DELETE CASCADE,
  legal_entity_id TEXT NOT NULL,
  parent_group_id TEXT,
  code TEXT NOT NULL CHECK (length(trim(code)) > 0),
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  account_type TEXT NOT NULL CHECK (account_type IN ('asset', 'liability', 'equity', 'income', 'expense')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_by_user_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id),
  UNIQUE (workspace_id, id, legal_entity_id),
  UNIQUE (workspace_id, legal_entity_id, code),
  FOREIGN KEY (workspace_id, legal_entity_id)
    REFERENCES legal_entities(workspace_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (workspace_id, parent_group_id, legal_entity_id)
    REFERENCES accounting_account_groups(workspace_id, id, legal_entity_id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS accounting_accounts (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT COALESCE(NULLIF(current_setting('app.workspace_id', true), ''), 'WS-DEFAULT')
    REFERENCES workspaces(id) ON DELETE CASCADE,
  legal_entity_id TEXT NOT NULL,
  account_group_id TEXT NOT NULL,
  code TEXT NOT NULL CHECK (length(trim(code)) > 0),
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  account_type TEXT NOT NULL CHECK (account_type IN ('asset', 'liability', 'equity', 'income', 'expense')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_by_user_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id),
  UNIQUE (workspace_id, id, legal_entity_id),
  UNIQUE (workspace_id, legal_entity_id, code),
  FOREIGN KEY (workspace_id, legal_entity_id)
    REFERENCES legal_entities(workspace_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (workspace_id, account_group_id, legal_entity_id)
    REFERENCES accounting_account_groups(workspace_id, id, legal_entity_id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS accounting_journals (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT COALESCE(NULLIF(current_setting('app.workspace_id', true), ''), 'WS-DEFAULT')
    REFERENCES workspaces(id) ON DELETE CASCADE,
  legal_entity_id TEXT NOT NULL,
  accounting_period_id TEXT NOT NULL,
  journal_number TEXT,
  source_type TEXT NOT NULL CHECK (source_type IN ('manual', 'payroll', 'expense', 'reversal')),
  source_record_id TEXT,
  source_event_version INTEGER NOT NULL DEFAULT 1 CHECK (source_event_version > 0),
  idempotency_key TEXT NOT NULL CHECK (length(trim(idempotency_key)) > 0),
  request_sha256 CHAR(64) NOT NULL CHECK (request_sha256 ~ '^[0-9a-f]{64}$'),
  accounting_date DATE NOT NULL,
  currency_code CHAR(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
  narration TEXT NOT NULL CHECK (length(trim(narration)) > 0),
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'pending_review', 'approved', 'posted')),
  created_by_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  approved_by_user_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
  approved_at TIMESTAMPTZ,
  posted_by_user_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
  posted_at TIMESTAMPTZ,
  reversal_of_journal_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((status IN ('draft', 'pending_review') AND approved_by_user_id IS NULL AND approved_at IS NULL)
      OR (status IN ('approved', 'posted') AND approved_by_user_id IS NOT NULL AND approved_at IS NOT NULL)),
  CHECK ((status = 'posted' AND posted_by_user_id IS NOT NULL AND posted_at IS NOT NULL AND journal_number IS NOT NULL)
      OR (status <> 'posted' AND posted_by_user_id IS NULL AND posted_at IS NULL AND journal_number IS NULL)),
  UNIQUE (workspace_id, id),
  UNIQUE (workspace_id, id, legal_entity_id),
  UNIQUE (workspace_id, legal_entity_id, idempotency_key),
  UNIQUE (workspace_id, legal_entity_id, journal_number),
  UNIQUE (workspace_id, reversal_of_journal_id),
  FOREIGN KEY (workspace_id, legal_entity_id)
    REFERENCES legal_entities(workspace_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (workspace_id, accounting_period_id, legal_entity_id)
    REFERENCES accounting_periods(workspace_id, id, legal_entity_id) ON DELETE RESTRICT,
  FOREIGN KEY (workspace_id, reversal_of_journal_id, legal_entity_id)
    REFERENCES accounting_journals(workspace_id, id, legal_entity_id) ON DELETE RESTRICT
);

CREATE UNIQUE INDEX IF NOT EXISTS accounting_journals_source_event_unique
  ON accounting_journals (workspace_id, legal_entity_id, source_type, source_record_id, source_event_version)
  WHERE source_record_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS accounting_journals_entity_date_idx
  ON accounting_journals (workspace_id, legal_entity_id, accounting_date DESC, status);

CREATE TABLE IF NOT EXISTS accounting_journal_lines (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  journal_id TEXT NOT NULL,
  legal_entity_id TEXT NOT NULL,
  account_id TEXT NOT NULL,
  line_number INTEGER NOT NULL CHECK (line_number > 0),
  description TEXT NOT NULL CHECK (length(trim(description)) > 0),
  account_code_snapshot TEXT NOT NULL CHECK (length(trim(account_code_snapshot)) > 0),
  account_name_snapshot TEXT NOT NULL CHECK (length(trim(account_name_snapshot)) > 0),
  debit_amount NUMERIC(20, 4) NOT NULL DEFAULT 0 CHECK (debit_amount >= 0),
  credit_amount NUMERIC(20, 4) NOT NULL DEFAULT 0 CHECK (credit_amount >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((debit_amount > 0 AND credit_amount = 0) OR (credit_amount > 0 AND debit_amount = 0)),
  UNIQUE (workspace_id, id),
  UNIQUE (workspace_id, journal_id, line_number),
  FOREIGN KEY (workspace_id, journal_id, legal_entity_id)
    REFERENCES accounting_journals(workspace_id, id, legal_entity_id) ON DELETE RESTRICT,
  FOREIGN KEY (workspace_id, account_id, legal_entity_id)
    REFERENCES accounting_accounts(workspace_id, id, legal_entity_id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS accounting_voucher_sequences (
  workspace_id TEXT NOT NULL,
  legal_entity_id TEXT NOT NULL,
  accounting_period_id TEXT NOT NULL,
  last_number BIGINT NOT NULL DEFAULT 0 CHECK (last_number >= 0),
  PRIMARY KEY (workspace_id, legal_entity_id, accounting_period_id),
  FOREIGN KEY (workspace_id, legal_entity_id)
    REFERENCES legal_entities(workspace_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (workspace_id, accounting_period_id, legal_entity_id)
    REFERENCES accounting_periods(workspace_id, id, legal_entity_id) ON DELETE RESTRICT
);

CREATE OR REPLACE FUNCTION app.guard_accounting_journal_transition()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  period_row accounting_periods%ROWTYPE;
  line_count BIGINT;
  debit_total NUMERIC(30, 4);
  credit_total NUMERIC(30, 4);
  next_number BIGINT;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'draft' THEN
      RAISE EXCEPTION 'Accounting journals must be created as drafts';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.status = 'posted' THEN
    RAISE EXCEPTION 'Posted journal entries are immutable; create a reversal';
  END IF;
  IF OLD.status = 'draft' AND NEW.status NOT IN ('draft', 'pending_review') THEN
    RAISE EXCEPTION 'Invalid accounting journal state transition';
  END IF;
  IF OLD.status = 'pending_review' AND NEW.status NOT IN ('pending_review', 'approved') THEN
    RAISE EXCEPTION 'Invalid accounting journal state transition';
  END IF;
  IF OLD.status = 'draft' AND NEW.status = 'pending_review'
    AND (to_jsonb(NEW) - ARRAY['status', 'updated_at'])
      IS DISTINCT FROM
        (to_jsonb(OLD) - ARRAY['status', 'updated_at']) THEN
    RAISE EXCEPTION 'Journal details cannot change while submitting for review';
  END IF;
  IF OLD.status = 'pending_review' AND NEW.status = 'pending_review'
    AND (to_jsonb(NEW) - ARRAY['updated_at'])
      IS DISTINCT FROM
        (to_jsonb(OLD) - ARRAY['updated_at']) THEN
    RAISE EXCEPTION 'Journal details cannot change while awaiting review';
  END IF;
  IF OLD.status = 'pending_review' AND NEW.status = 'approved'
    AND (to_jsonb(NEW) - ARRAY['status', 'approved_by_user_id', 'approved_at', 'updated_at'])
      IS DISTINCT FROM
        (to_jsonb(OLD) - ARRAY['status', 'approved_by_user_id', 'approved_at', 'updated_at']) THEN
    RAISE EXCEPTION 'Journal details cannot change during approval';
  END IF;
  IF OLD.status = 'approved' AND NEW.status NOT IN ('approved', 'posted') THEN
    RAISE EXCEPTION 'Approved journals cannot return to an editable state';
  END IF;
  IF OLD.status = 'approved'
    AND (to_jsonb(NEW) - ARRAY['status', 'posted_by_user_id', 'posted_at', 'journal_number', 'updated_at'])
      IS DISTINCT FROM
        (to_jsonb(OLD) - ARRAY['status', 'posted_by_user_id', 'posted_at', 'journal_number', 'updated_at']) THEN
    RAISE EXCEPTION 'Approved journal details are immutable';
  END IF;
  IF OLD.status = 'pending_review'
    AND NEW.status = 'approved'
    AND OLD.created_by_user_id = NEW.approved_by_user_id THEN
    RAISE EXCEPTION 'A journal preparer cannot approve their own journal';
  END IF;

  IF NEW.status = 'approved' THEN
    IF OLD.status <> 'approved'
      AND current_setting('app.role', true) NOT IN ('owner', 'admin', 'approver') THEN
      RAISE EXCEPTION 'Only an approver can approve a journal';
    END IF;
    IF NEW.approved_by_user_id IS NULL THEN
      RAISE EXCEPTION 'An approving user is required';
    END IF;
    NEW.approved_at := COALESCE(NEW.approved_at, now());
  END IF;

  IF OLD.status = 'approved' AND NEW.status = 'posted' THEN
    IF current_setting('app.role', true) NOT IN ('owner', 'admin', 'approver') THEN
      RAISE EXCEPTION 'Only an approver can post an approved journal';
    END IF;
    IF NEW.posted_by_user_id IS NULL OR NEW.posted_by_user_id = NEW.created_by_user_id THEN
      RAISE EXCEPTION 'Posting must be performed by a user other than the preparer';
    END IF;
    SELECT * INTO period_row
    FROM accounting_periods
    WHERE workspace_id = NEW.workspace_id
      AND id = NEW.accounting_period_id
      AND legal_entity_id = NEW.legal_entity_id
    FOR UPDATE;
    IF NOT FOUND OR period_row.status <> 'open'
      OR NEW.accounting_date < period_row.start_date
      OR NEW.accounting_date > period_row.end_date THEN
      RAISE EXCEPTION 'Journal date must be within an open accounting period';
    END IF;
    SELECT count(*), COALESCE(sum(debit_amount), 0), COALESCE(sum(credit_amount), 0)
    INTO line_count, debit_total, credit_total
    FROM accounting_journal_lines
    WHERE workspace_id = NEW.workspace_id
      AND journal_id = NEW.id
      AND legal_entity_id = NEW.legal_entity_id;
    IF line_count < 2 OR debit_total <= 0 OR debit_total <> credit_total THEN
      RAISE EXCEPTION 'Journal must contain at least two lines with equal non-zero debits and credits';
    END IF;
    IF EXISTS (
      SELECT 1
      FROM accounting_journal_lines line
      JOIN accounting_accounts account
        ON account.workspace_id = line.workspace_id
       AND account.id = line.account_id
       AND account.legal_entity_id = line.legal_entity_id
      WHERE line.workspace_id = NEW.workspace_id
        AND line.journal_id = NEW.id
        AND line.legal_entity_id = NEW.legal_entity_id
        AND account.status <> 'active'
    ) THEN
      RAISE EXCEPTION 'All accounts on a posted journal must be active';
    END IF;
    INSERT INTO accounting_voucher_sequences (workspace_id, legal_entity_id, accounting_period_id, last_number)
    VALUES (NEW.workspace_id, NEW.legal_entity_id, NEW.accounting_period_id, 1)
    ON CONFLICT (workspace_id, legal_entity_id, accounting_period_id)
    DO UPDATE SET last_number = accounting_voucher_sequences.last_number + 1
    RETURNING last_number INTO next_number;
    NEW.journal_number := period_row.name || '-' ||
      to_char(period_row.start_date, 'YYYYMMDD') || '-' || lpad(next_number::TEXT, 6, '0');
    NEW.posted_at := COALESCE(NEW.posted_at, now());
  END IF;

  NEW.updated_at := now();
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS accounting_journals_transition_guard ON accounting_journals;
CREATE TRIGGER accounting_journals_transition_guard
  BEFORE INSERT OR UPDATE ON accounting_journals
  FOR EACH ROW EXECUTE FUNCTION app.guard_accounting_journal_transition();

CREATE OR REPLACE FUNCTION app.guard_accounting_journal_line_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  parent_status TEXT;
BEGIN
  SELECT status INTO parent_status
  FROM accounting_journals
  WHERE workspace_id = COALESCE(NEW.workspace_id, OLD.workspace_id)
    AND id = COALESCE(NEW.journal_id, OLD.journal_id)
    AND legal_entity_id = COALESCE(NEW.legal_entity_id, OLD.legal_entity_id);
  IF parent_status IS DISTINCT FROM 'draft' THEN
    RAISE EXCEPTION 'Journal lines can only be changed while the journal is a draft';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS accounting_journal_lines_draft_only ON accounting_journal_lines;
CREATE TRIGGER accounting_journal_lines_draft_only
  BEFORE INSERT OR UPDATE OR DELETE ON accounting_journal_lines
  FOR EACH ROW EXECUTE FUNCTION app.guard_accounting_journal_line_mutation();

DO $$
DECLARE
  table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'accounting_account_groups', 'accounting_accounts', 'accounting_journals',
    'accounting_journal_lines', 'accounting_voucher_sequences'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', table_name);
  END LOOP;
END
$$;

CREATE POLICY accounting_account_groups_read ON accounting_account_groups
  FOR SELECT USING (workspace_id = NULLIF(current_setting('app.workspace_id', true), '')
    AND app.entity_allowed(legal_entity_id));
CREATE POLICY accounting_account_groups_write ON accounting_account_groups
  FOR ALL USING (workspace_id = NULLIF(current_setting('app.workspace_id', true), '')
    AND app.entity_allowed(legal_entity_id)
    AND current_setting('app.role', true) IN ('owner', 'admin', 'finance'))
  WITH CHECK (workspace_id = NULLIF(current_setting('app.workspace_id', true), '')
    AND app.entity_allowed(legal_entity_id)
    AND current_setting('app.role', true) IN ('owner', 'admin', 'finance'));

CREATE POLICY accounting_accounts_read ON accounting_accounts
  FOR SELECT USING (workspace_id = NULLIF(current_setting('app.workspace_id', true), '')
    AND app.entity_allowed(legal_entity_id));
CREATE POLICY accounting_accounts_write ON accounting_accounts
  FOR ALL USING (workspace_id = NULLIF(current_setting('app.workspace_id', true), '')
    AND app.entity_allowed(legal_entity_id)
    AND current_setting('app.role', true) IN ('owner', 'admin', 'finance'))
  WITH CHECK (workspace_id = NULLIF(current_setting('app.workspace_id', true), '')
    AND app.entity_allowed(legal_entity_id)
    AND current_setting('app.role', true) IN ('owner', 'admin', 'finance'));

CREATE POLICY accounting_journals_read ON accounting_journals
  FOR SELECT USING (workspace_id = NULLIF(current_setting('app.workspace_id', true), '')
    AND app.entity_allowed(legal_entity_id));
CREATE POLICY accounting_journals_insert ON accounting_journals
  FOR INSERT WITH CHECK (workspace_id = NULLIF(current_setting('app.workspace_id', true), '')
    AND app.entity_allowed(legal_entity_id)
    AND current_setting('app.role', true) IN ('owner', 'admin', 'finance'));
CREATE POLICY accounting_journals_update ON accounting_journals
  FOR UPDATE USING (workspace_id = NULLIF(current_setting('app.workspace_id', true), '')
    AND app.entity_allowed(legal_entity_id)
    AND current_setting('app.role', true) IN ('owner', 'admin', 'finance', 'approver'))
  WITH CHECK (workspace_id = NULLIF(current_setting('app.workspace_id', true), '')
    AND app.entity_allowed(legal_entity_id)
    AND current_setting('app.role', true) IN ('owner', 'admin', 'finance', 'approver'));

CREATE POLICY accounting_journal_lines_read ON accounting_journal_lines
  FOR SELECT USING (workspace_id = NULLIF(current_setting('app.workspace_id', true), '')
    AND app.entity_allowed(legal_entity_id));
CREATE POLICY accounting_journal_lines_insert ON accounting_journal_lines
  FOR INSERT WITH CHECK (workspace_id = NULLIF(current_setting('app.workspace_id', true), '')
    AND app.entity_allowed(legal_entity_id)
    AND current_setting('app.role', true) IN ('owner', 'admin', 'finance')
    AND EXISTS (
      SELECT 1 FROM accounting_journals journal
      WHERE journal.workspace_id = accounting_journal_lines.workspace_id
        AND journal.id = accounting_journal_lines.journal_id
        AND journal.legal_entity_id = accounting_journal_lines.legal_entity_id
        AND journal.status = 'draft'
    ));

CREATE POLICY accounting_voucher_sequences_write ON accounting_voucher_sequences
  FOR ALL USING (workspace_id = NULLIF(current_setting('app.workspace_id', true), '')
    AND app.entity_allowed(legal_entity_id)
    AND current_setting('app.role', true) IN ('owner', 'admin', 'finance', 'approver'))
  WITH CHECK (workspace_id = NULLIF(current_setting('app.workspace_id', true), '')
    AND app.entity_allowed(legal_entity_id)
    AND current_setting('app.role', true) IN ('owner', 'admin', 'finance', 'approver'));

DO $$
DECLARE
  table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'accounting_account_groups', 'accounting_accounts', 'accounting_journals',
    'accounting_journal_lines', 'accounting_voucher_sequences'
  ] LOOP
    EXECUTE format(
      'CREATE TRIGGER audit_%I_changes AFTER INSERT OR UPDATE OR DELETE ON %I
       FOR EACH ROW EXECUTE FUNCTION app.capture_audit_event()',
      table_name, table_name
    );
  END LOOP;
END
$$;
