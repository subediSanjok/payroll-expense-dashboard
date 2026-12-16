ALTER TABLE expenses
  ADD COLUMN IF NOT EXISTS currency_code CHAR(3) NOT NULL DEFAULT 'USD'
    CHECK (currency_code ~ '^[A-Z]{3}$');

CREATE TABLE IF NOT EXISTS exchange_rates (
  id TEXT PRIMARY KEY,
  from_currency CHAR(3) NOT NULL CHECK (from_currency ~ '^[A-Z]{3}$'),
  to_currency CHAR(3) NOT NULL CHECK (to_currency ~ '^[A-Z]{3}$'),
  rate NUMERIC(24, 12) NOT NULL CHECK (rate > 0),
  effective_from DATE NOT NULL,
  rate_type TEXT NOT NULL CHECK (rate_type IN ('demo', 'verified')),
  source_name TEXT NOT NULL CHECK (length(trim(source_name)) > 0),
  source_url TEXT,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (from_currency <> to_currency),
  CHECK (rate_type <> 'verified' OR source_url IS NOT NULL),
  UNIQUE (from_currency, to_currency, effective_from)
);

CREATE INDEX IF NOT EXISTS exchange_rates_effective_idx
  ON exchange_rates (from_currency, to_currency, effective_from DESC);

CREATE TABLE IF NOT EXISTS workspace_settings (
  setting_key TEXT PRIMARY KEY,
  setting_value TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO workspace_settings (setting_key, setting_value)
VALUES ('reporting_currency', 'USD')
ON CONFLICT (setting_key) DO NOTHING;
