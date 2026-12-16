CREATE TABLE IF NOT EXISTS expense_approvals (
  id TEXT PRIMARY KEY,
  expense_id TEXT NOT NULL REFERENCES expenses(id) ON DELETE CASCADE,
  action TEXT NOT NULL CHECK (action IN ('approved', 'rejected')),
  reviewer_name TEXT NOT NULL CHECK (length(trim(reviewer_name)) > 0),
  comment TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (expense_id)
);

CREATE INDEX IF NOT EXISTS expense_approvals_created_idx
  ON expense_approvals (created_at DESC);

CREATE TABLE IF NOT EXISTS expense_budgets (
  id TEXT PRIMARY KEY,
  period_month DATE NOT NULL CHECK (EXTRACT(DAY FROM period_month) = 1),
  category TEXT NOT NULL CHECK (length(trim(category)) > 0),
  legal_entity_id TEXT REFERENCES legal_entities(id) ON DELETE RESTRICT,
  amount NUMERIC(18, 4) NOT NULL CHECK (amount >= 0),
  currency_code CHAR(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS expense_budgets_global_unique
  ON expense_budgets (period_month, lower(category))
  WHERE legal_entity_id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS expense_budgets_entity_unique
  ON expense_budgets (period_month, lower(category), legal_entity_id)
  WHERE legal_entity_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS expense_budgets_period_idx
  ON expense_budgets (period_month, legal_entity_id, category);
