CREATE TABLE IF NOT EXISTS payroll_tax_years (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT COALESCE(NULLIF(current_setting('app.workspace_id', true), ''), 'WS-DEFAULT')
    REFERENCES workspaces(id) ON DELETE CASCADE,
  jurisdiction_code CHAR(2) NOT NULL CHECK (jurisdiction_code ~ '^[A-Z]{2}$'),
  label TEXT NOT NULL CHECK (length(trim(label)) BETWEEN 1 AND 80),
  starts_on DATE NOT NULL,
  ends_on DATE NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'closed', 'archived')),
  source_url TEXT,
  source_checksum CHAR(64),
  created_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (ends_on >= starts_on),
  CHECK (source_url IS NULL OR source_url ~ '^https://'),
  CHECK (source_checksum IS NULL OR source_checksum ~ '^[a-f0-9]{64}$'),
  UNIQUE (workspace_id, jurisdiction_code, label)
);

CREATE TABLE IF NOT EXISTS statutory_rule_versions (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT COALESCE(NULLIF(current_setting('app.workspace_id', true), ''), 'WS-DEFAULT')
    REFERENCES workspaces(id) ON DELETE CASCADE,
  legal_entity_id TEXT NOT NULL,
  tax_year_id TEXT REFERENCES payroll_tax_years(id) ON DELETE RESTRICT,
  jurisdiction_code CHAR(2) NOT NULL CHECK (jurisdiction_code ~ '^[A-Z]{2}$'),
  rule_key TEXT NOT NULL CHECK (rule_key IN (
    'annual_income_tax', 'monthly_tds', 'ssf_contributions', 'retirement_gratuity',
    'medical_accident_insurance', 'overtime', 'bonus', 'final_settlement'
  )),
  title TEXT NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 160),
  version TEXT NOT NULL CHECK (version ~ '^[0-9]+\.[0-9]+\.[0-9]+$'),
  effective_from DATE NOT NULL,
  effective_to DATE,
  calculation_method TEXT NOT NULL CHECK (calculation_method IN ('parameterized_formula', 'manual_verified_amount', 'not_applicable')),
  parameters JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(parameters) = 'object'),
  source_url TEXT NOT NULL CHECK (source_url ~ '^https://'),
  source_title TEXT NOT NULL CHECK (length(trim(source_title)) BETWEEN 1 AND 240),
  source_reference TEXT NOT NULL CHECK (length(trim(source_reference)) BETWEEN 1 AND 240),
  source_published_on DATE,
  source_checksum CHAR(64) NOT NULL CHECK (source_checksum ~ '^[a-f0-9]{64}$'),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'reviewed', 'approved', 'superseded', 'retired')),
  created_by_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  reviewed_by_user_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
  reviewed_at TIMESTAMPTZ,
  approved_by_user_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
  approved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (effective_to IS NULL OR effective_to >= effective_from),
  CHECK (
    status NOT IN ('reviewed', 'approved', 'superseded')
    OR (reviewed_by_user_id IS NOT NULL AND reviewed_at IS NOT NULL)
  ),
  CHECK (
    status NOT IN ('approved', 'superseded')
    OR (approved_by_user_id IS NOT NULL AND approved_at IS NOT NULL)
  ),
  FOREIGN KEY (workspace_id, legal_entity_id)
    REFERENCES legal_entities(workspace_id, id) ON DELETE RESTRICT,
  UNIQUE (workspace_id, legal_entity_id, rule_key, version)
);

CREATE INDEX IF NOT EXISTS statutory_rule_versions_lookup_idx
  ON statutory_rule_versions (workspace_id, legal_entity_id, rule_key, status, effective_from DESC);

CREATE TABLE IF NOT EXISTS employee_payroll_profiles (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT COALESCE(NULLIF(current_setting('app.workspace_id', true), ''), 'WS-DEFAULT')
    REFERENCES workspaces(id) ON DELETE CASCADE,
  employee_id TEXT NOT NULL,
  jurisdiction_code CHAR(2) NOT NULL CHECK (jurisdiction_code ~ '^[A-Z]{2}$'),
  effective_from DATE NOT NULL,
  effective_to DATE,
  tax_profile JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(tax_profile) = 'object'),
  created_by_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (effective_to IS NULL OR effective_to >= effective_from),
  FOREIGN KEY (workspace_id, employee_id)
    REFERENCES employees(workspace_id, id) ON DELETE CASCADE,
  UNIQUE (workspace_id, employee_id, effective_from)
);

CREATE TABLE IF NOT EXISTS payroll_calculation_rule_snapshots (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT COALESCE(NULLIF(current_setting('app.workspace_id', true), ''), 'WS-DEFAULT')
    REFERENCES workspaces(id) ON DELETE CASCADE,
  payroll_item_id TEXT NOT NULL,
  statutory_rule_version_id TEXT NOT NULL REFERENCES statutory_rule_versions(id) ON DELETE RESTRICT,
  rule_key TEXT NOT NULL,
  version TEXT NOT NULL,
  parameters JSONB NOT NULL CHECK (jsonb_typeof(parameters) = 'object'),
  source_url TEXT NOT NULL,
  source_checksum CHAR(64) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (workspace_id, payroll_item_id)
    REFERENCES payroll_items(workspace_id, id) ON DELETE CASCADE,
  UNIQUE (payroll_item_id, statutory_rule_version_id)
);

CREATE OR REPLACE FUNCTION app.enforce_statutory_rule_lifecycle()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' AND OLD.status IN ('approved', 'superseded') THEN
    RAISE EXCEPTION 'Approved statutory rule versions are immutable';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status IN ('approved', 'superseded') THEN
    RAISE EXCEPTION 'Approved statutory rule versions are immutable; create a new version instead';
  END IF;
  IF NEW.status = 'approved' AND NEW.created_by_user_id = NEW.approved_by_user_id THEN
    RAISE EXCEPTION 'Rule author cannot approve their own statutory rule version';
  END IF;
  IF NEW.status = 'approved' AND NEW.reviewed_by_user_id = NEW.approved_by_user_id THEN
    RAISE EXCEPTION 'Rule reviewer cannot approve the same statutory rule version';
  END IF;
  IF NEW.status = 'approved' AND EXISTS (
    SELECT 1 FROM statutory_rule_versions other
    WHERE other.workspace_id = NEW.workspace_id
      AND other.legal_entity_id = NEW.legal_entity_id
      AND other.rule_key = NEW.rule_key
      AND other.id <> NEW.id
      AND other.status = 'approved'
      AND other.effective_from <= COALESCE(NEW.effective_to, 'infinity'::date)
      AND COALESCE(other.effective_to, 'infinity'::date) >= NEW.effective_from
  ) THEN
    RAISE EXCEPTION 'Approved statutory rule versions cannot have overlapping effective dates';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS enforce_statutory_rule_lifecycle ON statutory_rule_versions;
CREATE TRIGGER enforce_statutory_rule_lifecycle
  BEFORE INSERT OR UPDATE OR DELETE ON statutory_rule_versions
  FOR EACH ROW EXECUTE FUNCTION app.enforce_statutory_rule_lifecycle();

DO $$
DECLARE
  table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'payroll_tax_years', 'statutory_rule_versions', 'employee_payroll_profiles', 'payroll_calculation_rule_snapshots'
  ] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS audit_%I_changes ON %I', table_name, table_name);
    EXECUTE format(
      'CREATE TRIGGER audit_%I_changes AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION app.capture_audit_event()',
      table_name, table_name
    );
  END LOOP;
END
$$;

ALTER TABLE payroll_tax_years ENABLE ROW LEVEL SECURITY;
ALTER TABLE payroll_tax_years FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_scope ON payroll_tax_years
  USING (
    workspace_id = NULLIF(current_setting('app.workspace_id', true), '')
    AND current_setting('app.role', true) <> 'employee'
  )
  WITH CHECK (
    workspace_id = NULLIF(current_setting('app.workspace_id', true), '')
    AND current_setting('app.role', true) IN ('owner', 'admin', 'finance')
  );

ALTER TABLE statutory_rule_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE statutory_rule_versions FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_scope ON statutory_rule_versions
  USING (app.tenant_record_allowed(workspace_id, legal_entity_id, NULL))
  WITH CHECK (
    workspace_id = NULLIF(current_setting('app.workspace_id', true), '')
    AND current_setting('app.role', true) IN ('owner', 'admin', 'finance', 'approver')
    AND app.entity_allowed(legal_entity_id)
  );

ALTER TABLE employee_payroll_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE employee_payroll_profiles FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_scope ON employee_payroll_profiles
  USING (
    EXISTS (
      SELECT 1 FROM employees employee
      WHERE employee.workspace_id = employee_payroll_profiles.workspace_id
        AND employee.id = employee_payroll_profiles.employee_id
        AND app.tenant_record_allowed(employee.workspace_id, employee.legal_entity_id, employee.id)
    )
  )
  WITH CHECK (
    workspace_id = NULLIF(current_setting('app.workspace_id', true), '')
    AND current_setting('app.role', true) IN ('owner', 'admin', 'finance')
  );

ALTER TABLE payroll_calculation_rule_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE payroll_calculation_rule_snapshots FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_scope ON payroll_calculation_rule_snapshots
  USING (
    EXISTS (
      SELECT 1 FROM payroll_items item
      WHERE item.workspace_id = payroll_calculation_rule_snapshots.workspace_id
        AND item.id = payroll_calculation_rule_snapshots.payroll_item_id
        AND app.tenant_record_allowed(item.workspace_id, item.legal_entity_id, item.employee_id)
    )
  )
  WITH CHECK (
    workspace_id = NULLIF(current_setting('app.workspace_id', true), '')
    AND current_setting('app.role', true) IN ('owner', 'admin', 'finance')
  );
