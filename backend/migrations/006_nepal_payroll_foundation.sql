ALTER TABLE employee_compensation_components
  ADD COLUMN IF NOT EXISTS tax_treatment TEXT NOT NULL DEFAULT 'taxable'
    CHECK (tax_treatment IN ('taxable', 'non_taxable', 'exempt', 'statutory_employee', 'statutory_employer')),
  ADD COLUMN IF NOT EXISTS payroll_category TEXT NOT NULL DEFAULT 'base_salary'
    CHECK (payroll_category IN (
      'base_salary', 'allowance', 'overtime', 'bonus', 'deduction',
      'employer_contribution', 'adjustment', 'final_settlement'
    ));

ALTER TABLE payroll_items
  ADD COLUMN IF NOT EXISTS taxable_earnings NUMERIC(18, 4) NOT NULL DEFAULT 0
    CHECK (taxable_earnings >= 0),
  ADD COLUMN IF NOT EXISTS non_taxable_earnings NUMERIC(18, 4) NOT NULL DEFAULT 0
    CHECK (non_taxable_earnings >= 0),
  ADD COLUMN IF NOT EXISTS overtime_earnings NUMERIC(18, 4) NOT NULL DEFAULT 0
    CHECK (overtime_earnings >= 0),
  ADD COLUMN IF NOT EXISTS bonus_earnings NUMERIC(18, 4) NOT NULL DEFAULT 0
    CHECK (bonus_earnings >= 0),
  ADD COLUMN IF NOT EXISTS adjustment_amount NUMERIC(18, 4) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS final_settlement_amount NUMERIC(18, 4) NOT NULL DEFAULT 0
    CHECK (final_settlement_amount >= 0),
  ADD COLUMN IF NOT EXISTS annual_taxable_income NUMERIC(18, 4),
  ADD COLUMN IF NOT EXISTS monthly_tds NUMERIC(18, 4) CHECK (monthly_tds >= 0),
  ADD COLUMN IF NOT EXISTS employee_statutory_contributions NUMERIC(18, 4) NOT NULL DEFAULT 0
    CHECK (employee_statutory_contributions >= 0),
  ADD COLUMN IF NOT EXISTS employer_statutory_contributions NUMERIC(18, 4) NOT NULL DEFAULT 0
    CHECK (employer_statutory_contributions >= 0);

CREATE TABLE IF NOT EXISTS payroll_adjustments (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT COALESCE(NULLIF(current_setting('app.workspace_id', true), ''), 'WS-DEFAULT')
    REFERENCES workspaces(id) ON DELETE CASCADE,
  payroll_period_id TEXT NOT NULL,
  employee_id TEXT NOT NULL,
  legal_entity_id TEXT NOT NULL,
  code TEXT NOT NULL CHECK (length(trim(code)) BETWEEN 1 AND 80),
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 160),
  adjustment_type TEXT NOT NULL CHECK (adjustment_type IN ('earning', 'deduction')),
  amount NUMERIC(18, 4) NOT NULL CHECK (amount >= 0),
  reason TEXT NOT NULL CHECK (length(trim(reason)) BETWEEN 1 AND 500),
  effective_date DATE NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'rejected', 'void')),
  created_by_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  approved_by_user_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
  approved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (approved_by_user_id IS NULL OR approved_at IS NOT NULL),
  UNIQUE (workspace_id, payroll_period_id, employee_id, code),
  FOREIGN KEY (workspace_id, payroll_period_id)
    REFERENCES payroll_periods(workspace_id, id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, employee_id)
    REFERENCES employees(workspace_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (workspace_id, legal_entity_id)
    REFERENCES legal_entities(workspace_id, id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS payroll_final_settlements (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT COALESCE(NULLIF(current_setting('app.workspace_id', true), ''), 'WS-DEFAULT')
    REFERENCES workspaces(id) ON DELETE CASCADE,
  payroll_period_id TEXT NOT NULL,
  employee_id TEXT NOT NULL,
  legal_entity_id TEXT NOT NULL,
  separation_date DATE NOT NULL,
  reason TEXT NOT NULL CHECK (length(trim(reason)) BETWEEN 1 AND 500),
  unused_leave_amount NUMERIC(18, 4) NOT NULL DEFAULT 0 CHECK (unused_leave_amount >= 0),
  notice_pay_amount NUMERIC(18, 4) NOT NULL DEFAULT 0 CHECK (notice_pay_amount >= 0),
  gratuity_amount NUMERIC(18, 4) NOT NULL DEFAULT 0 CHECK (gratuity_amount >= 0),
  provident_fund_amount NUMERIC(18, 4) NOT NULL DEFAULT 0 CHECK (provident_fund_amount >= 0),
  deductions_amount NUMERIC(18, 4) NOT NULL DEFAULT 0 CHECK (deductions_amount >= 0),
  net_settlement_amount NUMERIC(18, 4) NOT NULL CHECK (net_settlement_amount >= 0),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'paid', 'void')),
  approved_by_user_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
  approved_at TIMESTAMPTZ,
  created_by_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (approved_by_user_id IS NULL OR approved_at IS NOT NULL),
  FOREIGN KEY (workspace_id, payroll_period_id)
    REFERENCES payroll_periods(workspace_id, id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, employee_id)
    REFERENCES employees(workspace_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (workspace_id, legal_entity_id)
    REFERENCES legal_entities(workspace_id, id) ON DELETE RESTRICT,
  UNIQUE (workspace_id, payroll_period_id, employee_id)
);

CREATE INDEX IF NOT EXISTS payroll_adjustments_period_employee_idx
  ON payroll_adjustments (workspace_id, payroll_period_id, employee_id);

CREATE INDEX IF NOT EXISTS payroll_final_settlements_period_employee_idx
  ON payroll_final_settlements (workspace_id, payroll_period_id, employee_id);

DO $$
DECLARE
  table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'payroll_adjustments', 'payroll_final_settlements'
  ] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS audit_%I_changes ON %I', table_name, table_name);
    EXECUTE format(
      'CREATE TRIGGER audit_%I_changes AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION app.capture_audit_event()',
      table_name, table_name
    );
  END LOOP;
END
$$;

ALTER TABLE payroll_adjustments ENABLE ROW LEVEL SECURITY;
ALTER TABLE payroll_adjustments FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_scope ON payroll_adjustments
  USING (app.tenant_record_allowed(workspace_id, legal_entity_id, employee_id))
  WITH CHECK (
    workspace_id = NULLIF(current_setting('app.workspace_id', true), '')
    AND current_setting('app.role', true) IN ('owner', 'admin', 'finance', 'approver')
  );

ALTER TABLE payroll_final_settlements ENABLE ROW LEVEL SECURITY;
ALTER TABLE payroll_final_settlements FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_scope ON payroll_final_settlements
  USING (app.tenant_record_allowed(workspace_id, legal_entity_id, employee_id))
  WITH CHECK (
    workspace_id = NULLIF(current_setting('app.workspace_id', true), '')
    AND current_setting('app.role', true) IN ('owner', 'admin', 'finance', 'approver')
  );
