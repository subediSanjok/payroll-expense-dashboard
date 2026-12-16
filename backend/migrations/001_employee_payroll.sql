CREATE TABLE IF NOT EXISTS legal_entities (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  country_code CHAR(2) NOT NULL CHECK (country_code ~ '^[A-Z]{2}$'),
  currency_code CHAR(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
  timezone TEXT NOT NULL DEFAULT 'UTC',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (country_code, name)
);

CREATE TABLE IF NOT EXISTS departments (
  id TEXT PRIMARY KEY,
  legal_entity_id TEXT REFERENCES legal_entities(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (legal_entity_id, name)
);

ALTER TABLE employees
  ADD COLUMN IF NOT EXISTS country_code CHAR(2),
  ADD COLUMN IF NOT EXISTS legal_entity_id TEXT REFERENCES legal_entities(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS department_id TEXT REFERENCES departments(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS employment_status TEXT NOT NULL DEFAULT 'active'
    CHECK (employment_status IN ('active', 'inactive')),
  ADD COLUMN IF NOT EXISTS salary_currency CHAR(3) NOT NULL DEFAULT 'USD'
    CHECK (salary_currency ~ '^[A-Z]{3}$'),
  ADD COLUMN IF NOT EXISTS start_date DATE,
  ADD COLUMN IF NOT EXISTS end_date DATE;

CREATE TABLE IF NOT EXISTS employee_compensation_components (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  component_type TEXT NOT NULL CHECK (component_type IN ('earning', 'deduction', 'employer_contribution')),
  calculation_method TEXT NOT NULL CHECK (calculation_method IN ('fixed', 'percentage')),
  amount NUMERIC(18, 4) NOT NULL CHECK (amount >= 0),
  percentage_basis TEXT CHECK (percentage_basis IN ('base_salary', 'gross_earnings')),
  currency_code CHAR(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
  frequency TEXT NOT NULL CHECK (frequency IN ('monthly', 'one_time')),
  effective_from DATE NOT NULL,
  effective_to DATE,
  is_statutory BOOLEAN NOT NULL DEFAULT false,
  jurisdiction_code CHAR(2),
  source_url TEXT,
  source_verified_on DATE,
  reviewed_by TEXT,
  reviewed_at TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'reviewed', 'inactive')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (effective_to IS NULL OR effective_to >= effective_from),
  CHECK (
    (calculation_method = 'fixed' AND percentage_basis IS NULL)
    OR (calculation_method = 'percentage' AND percentage_basis IS NOT NULL AND frequency = 'monthly')
  ),
  CHECK (
    NOT is_statutory OR status <> 'reviewed'
    OR (jurisdiction_code IS NOT NULL AND source_url IS NOT NULL AND source_verified_on IS NOT NULL AND reviewed_by IS NOT NULL)
  ),
  UNIQUE (employee_id, code, effective_from)
);

CREATE INDEX IF NOT EXISTS employee_compensation_active_idx
  ON employee_compensation_components (employee_id, effective_from, effective_to);

CREATE TABLE IF NOT EXISTS payroll_periods (
  id TEXT PRIMARY KEY,
  legal_entity_id TEXT NOT NULL REFERENCES legal_entities(id) ON DELETE RESTRICT,
  name TEXT NOT NULL,
  frequency TEXT NOT NULL CHECK (frequency IN ('monthly', 'semi_monthly', 'biweekly', 'weekly', 'custom')),
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  pay_date DATE NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'pending_approval', 'approved', 'rejected')),
  created_by TEXT,
  submitted_at TIMESTAMPTZ,
  decision_at TIMESTAMPTZ,
  rejection_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (end_date >= start_date),
  CHECK (pay_date >= start_date),
  UNIQUE (legal_entity_id, frequency, start_date, end_date)
);

CREATE TABLE IF NOT EXISTS payroll_items (
  id TEXT PRIMARY KEY,
  payroll_period_id TEXT NOT NULL REFERENCES payroll_periods(id) ON DELETE CASCADE,
  employee_id TEXT REFERENCES employees(id) ON DELETE SET NULL,
  employee_name TEXT NOT NULL,
  country_code CHAR(2),
  currency_code CHAR(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
  gross_earnings NUMERIC(18, 4) NOT NULL CHECK (gross_earnings >= 0),
  total_deductions NUMERIC(18, 4) NOT NULL CHECK (total_deductions >= 0),
  employer_contributions NUMERIC(18, 4) NOT NULL CHECK (employer_contributions >= 0),
  net_amount NUMERIC(18, 4) NOT NULL CHECK (net_amount >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (payroll_period_id, employee_id)
);

CREATE TABLE IF NOT EXISTS payroll_item_components (
  id TEXT PRIMARY KEY,
  payroll_item_id TEXT NOT NULL REFERENCES payroll_items(id) ON DELETE CASCADE,
  source_component_id TEXT REFERENCES employee_compensation_components(id) ON DELETE SET NULL,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  component_type TEXT NOT NULL CHECK (component_type IN ('earning', 'deduction', 'employer_contribution')),
  calculation_method TEXT NOT NULL CHECK (calculation_method IN ('fixed', 'percentage')),
  configured_amount NUMERIC(18, 4) NOT NULL CHECK (configured_amount >= 0),
  calculated_amount NUMERIC(18, 4) NOT NULL CHECK (calculated_amount >= 0),
  currency_code CHAR(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
  is_statutory BOOLEAN NOT NULL DEFAULT false,
  jurisdiction_code CHAR(2),
  source_url TEXT,
  source_verified_on DATE,
  reviewed_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS payroll_approvals (
  id TEXT PRIMARY KEY,
  payroll_period_id TEXT NOT NULL REFERENCES payroll_periods(id) ON DELETE CASCADE,
  action TEXT NOT NULL CHECK (action IN ('submitted', 'approved', 'rejected')),
  actor_name TEXT NOT NULL CHECK (length(trim(actor_name)) > 0),
  comment TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS payroll_periods_entity_period_idx
  ON payroll_periods (legal_entity_id, start_date DESC);
CREATE INDEX IF NOT EXISTS payroll_items_period_idx
  ON payroll_items (payroll_period_id);
CREATE INDEX IF NOT EXISTS payroll_approvals_period_idx
  ON payroll_approvals (payroll_period_id, created_at);

INSERT INTO employee_compensation_components (
  id, employee_id, code, name, component_type, calculation_method, amount,
  currency_code, frequency, effective_from, status
)
SELECT
  'COMP-BASE-' || e.id, e.id, 'BASE_SALARY', 'Base salary', 'earning', 'fixed',
  e.salary, 'USD', 'monthly', CURRENT_DATE, 'reviewed'
FROM employees e
WHERE NOT EXISTS (
  SELECT 1
  FROM employee_compensation_components c
  WHERE c.employee_id = e.id AND c.code = 'BASE_SALARY'
);
