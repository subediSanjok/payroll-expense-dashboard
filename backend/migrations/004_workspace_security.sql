CREATE TABLE IF NOT EXISTS workspaces (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO workspaces (id, name)
VALUES ('WS-DEFAULT', 'Northstar Studio')
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  display_name TEXT NOT NULL CHECK (length(trim(display_name)) > 0),
  password_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower_unique ON users (lower(email));

CREATE TABLE IF NOT EXISTS workspace_memberships (
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'finance', 'approver', 'employee', 'auditor')),
  employee_id TEXT,
  all_entities BOOLEAN NOT NULL DEFAULT true,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, user_id)
);

CREATE TABLE IF NOT EXISTS workspace_membership_entities (
  workspace_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  legal_entity_id TEXT NOT NULL,
  PRIMARY KEY (workspace_id, user_id, legal_entity_id),
  FOREIGN KEY (workspace_id, user_id)
    REFERENCES workspace_memberships(workspace_id, user_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS user_sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  csrf_token TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS user_sessions_user_active_idx
  ON user_sessions (user_id, expires_at) WHERE revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS workspace_invitations (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'finance', 'approver', 'employee', 'auditor')),
  employee_id TEXT,
  all_entities BOOLEAN NOT NULL DEFAULT true,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  accepted_at TIMESTAMPTZ,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS workspace_invitations_pending_idx
  ON workspace_invitations (workspace_id, lower(email), expires_at)
  WHERE accepted_at IS NULL;

CREATE TABLE IF NOT EXISTS workspace_invitation_entities (
  invitation_id TEXT NOT NULL REFERENCES workspace_invitations(id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  legal_entity_id TEXT NOT NULL,
  PRIMARY KEY (invitation_id, legal_entity_id)
);

CREATE TABLE IF NOT EXISTS password_reset_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS auth_login_limits (
  dimension TEXT NOT NULL CHECK (dimension IN ('email', 'ip')),
  identifier_hash TEXT NOT NULL,
  failed_attempts INTEGER NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0),
  window_started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  locked_until TIMESTAMPTZ,
  PRIMARY KEY (dimension, identifier_hash)
);

CREATE TABLE IF NOT EXISTS bootstrap_state (
  id BOOLEAN PRIMARY KEY DEFAULT true CHECK (id),
  completed_at TIMESTAMPTZ
);

INSERT INTO bootstrap_state (id) VALUES (true) ON CONFLICT (id) DO NOTHING;

ALTER TABLE legal_entities
  ADD COLUMN IF NOT EXISTS workspace_id TEXT NOT NULL DEFAULT 'WS-DEFAULT'
    REFERENCES workspaces(id) ON DELETE CASCADE;
ALTER TABLE departments
  ADD COLUMN IF NOT EXISTS workspace_id TEXT NOT NULL DEFAULT 'WS-DEFAULT'
    REFERENCES workspaces(id) ON DELETE CASCADE;
ALTER TABLE employees
  ADD COLUMN IF NOT EXISTS workspace_id TEXT NOT NULL DEFAULT 'WS-DEFAULT'
    REFERENCES workspaces(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS user_id TEXT REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE employee_compensation_components
  ADD COLUMN IF NOT EXISTS workspace_id TEXT NOT NULL DEFAULT 'WS-DEFAULT'
    REFERENCES workspaces(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS legal_entity_id TEXT;
ALTER TABLE payroll_periods
  ADD COLUMN IF NOT EXISTS workspace_id TEXT NOT NULL DEFAULT 'WS-DEFAULT'
    REFERENCES workspaces(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS created_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE payroll_items
  ADD COLUMN IF NOT EXISTS workspace_id TEXT NOT NULL DEFAULT 'WS-DEFAULT'
    REFERENCES workspaces(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS legal_entity_id TEXT;
ALTER TABLE payroll_item_components
  ADD COLUMN IF NOT EXISTS workspace_id TEXT NOT NULL DEFAULT 'WS-DEFAULT'
    REFERENCES workspaces(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS legal_entity_id TEXT,
  ADD COLUMN IF NOT EXISTS employee_id TEXT;
ALTER TABLE payroll_approvals
  ADD COLUMN IF NOT EXISTS workspace_id TEXT NOT NULL DEFAULT 'WS-DEFAULT'
    REFERENCES workspaces(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS legal_entity_id TEXT,
  ADD COLUMN IF NOT EXISTS actor_id TEXT REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE expenses
  ADD COLUMN IF NOT EXISTS workspace_id TEXT NOT NULL DEFAULT 'WS-DEFAULT'
    REFERENCES workspaces(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS legal_entity_id TEXT;
ALTER TABLE expense_approvals
  ADD COLUMN IF NOT EXISTS workspace_id TEXT NOT NULL DEFAULT 'WS-DEFAULT'
    REFERENCES workspaces(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS legal_entity_id TEXT,
  ADD COLUMN IF NOT EXISTS employee_id TEXT,
  ADD COLUMN IF NOT EXISTS actor_id TEXT REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE expense_budgets
  ADD COLUMN IF NOT EXISTS workspace_id TEXT NOT NULL DEFAULT 'WS-DEFAULT'
    REFERENCES workspaces(id) ON DELETE CASCADE;
ALTER TABLE exchange_rates
  ADD COLUMN IF NOT EXISTS workspace_id TEXT NOT NULL DEFAULT 'WS-DEFAULT'
    REFERENCES workspaces(id) ON DELETE CASCADE;
ALTER TABLE workspace_settings
  ADD COLUMN IF NOT EXISTS workspace_id TEXT NOT NULL DEFAULT 'WS-DEFAULT'
    REFERENCES workspaces(id) ON DELETE CASCADE;

UPDATE employee_compensation_components c
SET workspace_id = e.workspace_id, legal_entity_id = e.legal_entity_id
FROM employees e
WHERE e.id = c.employee_id;

UPDATE payroll_items i
SET workspace_id = p.workspace_id, legal_entity_id = p.legal_entity_id
FROM payroll_periods p
WHERE p.id = i.payroll_period_id;

UPDATE payroll_item_components c
SET workspace_id = i.workspace_id, legal_entity_id = i.legal_entity_id, employee_id = i.employee_id
FROM payroll_items i
WHERE i.id = c.payroll_item_id;

UPDATE payroll_approvals a
SET workspace_id = p.workspace_id, legal_entity_id = p.legal_entity_id
FROM payroll_periods p
WHERE p.id = a.payroll_period_id;

UPDATE expenses x
SET legal_entity_id = e.legal_entity_id
FROM employees e
WHERE e.id = x.employee_id;

UPDATE expense_approvals a
SET workspace_id = x.workspace_id, legal_entity_id = x.legal_entity_id, employee_id = x.employee_id
FROM expenses x
WHERE x.id = a.expense_id;

ALTER TABLE legal_entities ALTER COLUMN workspace_id
  SET DEFAULT COALESCE(NULLIF(current_setting('app.workspace_id', true), ''), 'WS-DEFAULT');
ALTER TABLE departments ALTER COLUMN workspace_id
  SET DEFAULT COALESCE(NULLIF(current_setting('app.workspace_id', true), ''), 'WS-DEFAULT');
ALTER TABLE employees ALTER COLUMN workspace_id
  SET DEFAULT COALESCE(NULLIF(current_setting('app.workspace_id', true), ''), 'WS-DEFAULT');
ALTER TABLE employee_compensation_components ALTER COLUMN workspace_id
  SET DEFAULT COALESCE(NULLIF(current_setting('app.workspace_id', true), ''), 'WS-DEFAULT');
ALTER TABLE payroll_periods ALTER COLUMN workspace_id
  SET DEFAULT COALESCE(NULLIF(current_setting('app.workspace_id', true), ''), 'WS-DEFAULT');
ALTER TABLE payroll_items ALTER COLUMN workspace_id
  SET DEFAULT COALESCE(NULLIF(current_setting('app.workspace_id', true), ''), 'WS-DEFAULT');
ALTER TABLE payroll_item_components ALTER COLUMN workspace_id
  SET DEFAULT COALESCE(NULLIF(current_setting('app.workspace_id', true), ''), 'WS-DEFAULT');
ALTER TABLE payroll_approvals ALTER COLUMN workspace_id
  SET DEFAULT COALESCE(NULLIF(current_setting('app.workspace_id', true), ''), 'WS-DEFAULT');
ALTER TABLE expenses ALTER COLUMN workspace_id
  SET DEFAULT COALESCE(NULLIF(current_setting('app.workspace_id', true), ''), 'WS-DEFAULT');
ALTER TABLE expense_approvals ALTER COLUMN workspace_id
  SET DEFAULT COALESCE(NULLIF(current_setting('app.workspace_id', true), ''), 'WS-DEFAULT');
ALTER TABLE expense_budgets ALTER COLUMN workspace_id
  SET DEFAULT COALESCE(NULLIF(current_setting('app.workspace_id', true), ''), 'WS-DEFAULT');
ALTER TABLE exchange_rates ALTER COLUMN workspace_id
  SET DEFAULT COALESCE(NULLIF(current_setting('app.workspace_id', true), ''), 'WS-DEFAULT');
ALTER TABLE workspace_settings ALTER COLUMN workspace_id
  SET DEFAULT COALESCE(NULLIF(current_setting('app.workspace_id', true), ''), 'WS-DEFAULT');

ALTER TABLE legal_entities DROP CONSTRAINT IF EXISTS legal_entities_country_code_name_key;
ALTER TABLE departments DROP CONSTRAINT IF EXISTS departments_legal_entity_id_name_key;
ALTER TABLE exchange_rates DROP CONSTRAINT IF EXISTS exchange_rates_from_currency_to_currency_effective_from_key;
ALTER TABLE workspace_settings DROP CONSTRAINT IF EXISTS workspace_settings_pkey;

CREATE UNIQUE INDEX IF NOT EXISTS legal_entities_workspace_id_unique ON legal_entities (workspace_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS departments_workspace_id_unique ON departments (workspace_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS employees_workspace_id_unique ON employees (workspace_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS employees_workspace_user_unique
  ON employees (workspace_id, user_id) WHERE user_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS payroll_periods_workspace_id_unique ON payroll_periods (workspace_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS payroll_items_workspace_id_unique ON payroll_items (workspace_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS expenses_workspace_id_unique ON expenses (workspace_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS legal_entities_workspace_name_unique
  ON legal_entities (workspace_id, country_code, lower(name));
CREATE UNIQUE INDEX IF NOT EXISTS departments_workspace_entity_name_unique
  ON departments (workspace_id, COALESCE(legal_entity_id, ''), lower(name));
CREATE UNIQUE INDEX IF NOT EXISTS exchange_rates_workspace_effective_unique
  ON exchange_rates (workspace_id, from_currency, to_currency, effective_from);
DROP INDEX IF EXISTS expense_budgets_global_unique;
DROP INDEX IF EXISTS expense_budgets_entity_unique;
CREATE UNIQUE INDEX expense_budgets_global_unique
  ON expense_budgets (workspace_id, period_month, lower(category))
  WHERE legal_entity_id IS NULL;
CREATE UNIQUE INDEX expense_budgets_entity_unique
  ON expense_budgets (workspace_id, period_month, lower(category), legal_entity_id)
  WHERE legal_entity_id IS NOT NULL;
ALTER TABLE workspace_settings ADD CONSTRAINT workspace_settings_pkey PRIMARY KEY (workspace_id, setting_key);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'employees_workspace_entity_fk') THEN
    ALTER TABLE employees ADD CONSTRAINT employees_workspace_entity_fk
      FOREIGN KEY (workspace_id, legal_entity_id) REFERENCES legal_entities(workspace_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'membership_workspace_employee_fk') THEN
    ALTER TABLE workspace_memberships ADD CONSTRAINT membership_workspace_employee_fk
      FOREIGN KEY (workspace_id, employee_id) REFERENCES employees(workspace_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'membership_scope_workspace_entity_fk') THEN
    ALTER TABLE workspace_membership_entities ADD CONSTRAINT membership_scope_workspace_entity_fk
      FOREIGN KEY (workspace_id, legal_entity_id) REFERENCES legal_entities(workspace_id, id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invitation_workspace_employee_fk') THEN
    ALTER TABLE workspace_invitations ADD CONSTRAINT invitation_workspace_employee_fk
      FOREIGN KEY (workspace_id, employee_id) REFERENCES employees(workspace_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invitation_scope_workspace_entity_fk') THEN
    ALTER TABLE workspace_invitation_entities ADD CONSTRAINT invitation_scope_workspace_entity_fk
      FOREIGN KEY (workspace_id, legal_entity_id) REFERENCES legal_entities(workspace_id, id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'employees_workspace_department_fk') THEN
    ALTER TABLE employees ADD CONSTRAINT employees_workspace_department_fk
      FOREIGN KEY (workspace_id, department_id) REFERENCES departments(workspace_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'departments_workspace_entity_fk') THEN
    ALTER TABLE departments ADD CONSTRAINT departments_workspace_entity_fk
      FOREIGN KEY (workspace_id, legal_entity_id) REFERENCES legal_entities(workspace_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'compensation_workspace_employee_fk') THEN
    ALTER TABLE employee_compensation_components ADD CONSTRAINT compensation_workspace_employee_fk
      FOREIGN KEY (workspace_id, employee_id) REFERENCES employees(workspace_id, id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'compensation_workspace_entity_fk') THEN
    ALTER TABLE employee_compensation_components ADD CONSTRAINT compensation_workspace_entity_fk
      FOREIGN KEY (workspace_id, legal_entity_id) REFERENCES legal_entities(workspace_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_periods_workspace_entity_fk') THEN
    ALTER TABLE payroll_periods ADD CONSTRAINT payroll_periods_workspace_entity_fk
      FOREIGN KEY (workspace_id, legal_entity_id) REFERENCES legal_entities(workspace_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_items_workspace_period_fk') THEN
    ALTER TABLE payroll_items ADD CONSTRAINT payroll_items_workspace_period_fk
      FOREIGN KEY (workspace_id, payroll_period_id) REFERENCES payroll_periods(workspace_id, id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_items_workspace_entity_fk') THEN
    ALTER TABLE payroll_items ADD CONSTRAINT payroll_items_workspace_entity_fk
      FOREIGN KEY (workspace_id, legal_entity_id) REFERENCES legal_entities(workspace_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_items_workspace_employee_fk') THEN
    ALTER TABLE payroll_items ADD CONSTRAINT payroll_items_workspace_employee_fk
      FOREIGN KEY (workspace_id, employee_id) REFERENCES employees(workspace_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_components_workspace_item_fk') THEN
    ALTER TABLE payroll_item_components ADD CONSTRAINT payroll_components_workspace_item_fk
      FOREIGN KEY (workspace_id, payroll_item_id) REFERENCES payroll_items(workspace_id, id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_approvals_workspace_period_fk') THEN
    ALTER TABLE payroll_approvals ADD CONSTRAINT payroll_approvals_workspace_period_fk
      FOREIGN KEY (workspace_id, payroll_period_id) REFERENCES payroll_periods(workspace_id, id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_approvals_workspace_entity_fk') THEN
    ALTER TABLE payroll_approvals ADD CONSTRAINT payroll_approvals_workspace_entity_fk
      FOREIGN KEY (workspace_id, legal_entity_id) REFERENCES legal_entities(workspace_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'expenses_workspace_employee_fk') THEN
    ALTER TABLE expenses ADD CONSTRAINT expenses_workspace_employee_fk
      FOREIGN KEY (workspace_id, employee_id) REFERENCES employees(workspace_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'expenses_workspace_entity_fk') THEN
    ALTER TABLE expenses ADD CONSTRAINT expenses_workspace_entity_fk
      FOREIGN KEY (workspace_id, legal_entity_id) REFERENCES legal_entities(workspace_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'expense_approvals_workspace_expense_fk') THEN
    ALTER TABLE expense_approvals ADD CONSTRAINT expense_approvals_workspace_expense_fk
      FOREIGN KEY (workspace_id, expense_id) REFERENCES expenses(workspace_id, id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'expense_budgets_workspace_entity_fk') THEN
    ALTER TABLE expense_budgets ADD CONSTRAINT expense_budgets_workspace_entity_fk
      FOREIGN KEY (workspace_id, legal_entity_id) REFERENCES legal_entities(workspace_id, id);
  END IF;
END
$$;

CREATE TABLE IF NOT EXISTS audit_events (
  id BIGSERIAL PRIMARY KEY,
  workspace_id TEXT REFERENCES workspaces(id) ON DELETE SET NULL,
  actor_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id TEXT,
  legal_entity_id TEXT,
  changed_fields TEXT[] NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS audit_events_workspace_created_idx
  ON audit_events (workspace_id, created_at DESC);

CREATE SCHEMA IF NOT EXISTS app;

CREATE OR REPLACE FUNCTION app.entity_allowed(target_entity_id TEXT)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
AS $$
  SELECT CASE
    WHEN target_entity_id IS NULL THEN current_setting('app.all_entities', true) = 'true'
    ELSE current_setting('app.all_entities', true) = 'true'
      OR target_entity_id = ANY(string_to_array(NULLIF(current_setting('app.entity_ids', true), ''), ','))
  END
$$;

CREATE OR REPLACE FUNCTION app.tenant_record_allowed(
  target_workspace_id TEXT,
  target_entity_id TEXT,
  target_employee_id TEXT
)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
AS $$
  SELECT target_workspace_id = NULLIF(current_setting('app.workspace_id', true), '')
    AND (
      (
        current_setting('app.role', true) = 'employee'
        AND target_employee_id = NULLIF(current_setting('app.employee_id', true), '')
      )
      OR (
        COALESCE(current_setting('app.role', true), '') <> 'employee'
        AND app.entity_allowed(target_entity_id)
      )
    )
$$;

CREATE OR REPLACE FUNCTION app.capture_audit_event()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, app
AS $$
DECLARE
  old_row JSONB := CASE WHEN TG_OP = 'INSERT' THEN '{}'::jsonb ELSE to_jsonb(OLD) END;
  new_row JSONB := CASE WHEN TG_OP = 'DELETE' THEN '{}'::jsonb ELSE to_jsonb(NEW) END;
  workspace_value TEXT := COALESCE(
    new_row ->> 'workspace_id',
    old_row ->> 'workspace_id',
    CASE WHEN TG_TABLE_NAME = 'workspaces' THEN COALESCE(new_row ->> 'id', old_row ->> 'id') END
  );
  resource_value TEXT := COALESCE(
    new_row ->> 'id', old_row ->> 'id',
    new_row ->> 'user_id', old_row ->> 'user_id',
    new_row ->> 'invitation_id', old_row ->> 'invitation_id',
    new_row ->> 'setting_key', old_row ->> 'setting_key'
  );
  entity_value TEXT := COALESCE(new_row ->> 'legal_entity_id', old_row ->> 'legal_entity_id');
  changed TEXT[];
BEGIN
  SELECT COALESCE(array_agg(keys.key ORDER BY keys.key), '{}')
  INTO changed
  FROM (
    SELECT jsonb_object_keys(old_row) AS key
    UNION
    SELECT jsonb_object_keys(new_row) AS key
  ) AS keys
  WHERE old_row -> keys.key IS DISTINCT FROM new_row -> keys.key;

  INSERT INTO audit_events (
    workspace_id, actor_id, action, resource_type, resource_id, legal_entity_id, changed_fields
  ) VALUES (
    workspace_value,
    NULLIF(current_setting('app.user_id', true), ''),
    lower(TG_OP),
    TG_TABLE_NAME,
    resource_value,
    entity_value,
    changed
  );
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END
$$;

CREATE OR REPLACE FUNCTION app.prevent_audit_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Audit events are append-only';
END
$$;

DROP TRIGGER IF EXISTS audit_events_append_only ON audit_events;
CREATE TRIGGER audit_events_append_only
  BEFORE UPDATE OR DELETE ON audit_events
  FOR EACH ROW EXECUTE FUNCTION app.prevent_audit_mutation();

DO $$
DECLARE
  table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'legal_entities', 'departments', 'employees', 'employee_compensation_components',
    'payroll_periods', 'payroll_items', 'payroll_item_components', 'payroll_approvals',
    'expenses', 'expense_approvals', 'expense_budgets', 'exchange_rates', 'workspace_settings',
    'workspaces', 'workspace_memberships', 'workspace_membership_entities',
    'workspace_invitations', 'workspace_invitation_entities', 'password_reset_tokens'
  ] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS audit_%I_changes ON %I', table_name, table_name);
    EXECUTE format(
      'CREATE TRIGGER audit_%I_changes AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION app.capture_audit_event()',
      table_name, table_name
    );
  END LOOP;
END
$$;

ALTER TABLE legal_entities ENABLE ROW LEVEL SECURITY;
ALTER TABLE legal_entities FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_scope ON legal_entities
  USING (app.tenant_record_allowed(workspace_id, id, NULL))
  WITH CHECK (app.tenant_record_allowed(workspace_id, id, NULL));

ALTER TABLE departments ENABLE ROW LEVEL SECURITY;
ALTER TABLE departments FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_scope ON departments
  USING (app.tenant_record_allowed(workspace_id, legal_entity_id, NULL))
  WITH CHECK (app.tenant_record_allowed(workspace_id, legal_entity_id, NULL));

ALTER TABLE employees ENABLE ROW LEVEL SECURITY;
ALTER TABLE employees FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_scope ON employees
  USING (app.tenant_record_allowed(workspace_id, legal_entity_id, id))
  WITH CHECK (
    workspace_id = NULLIF(current_setting('app.workspace_id', true), '')
    AND current_setting('app.role', true) IN ('owner', 'admin')
    AND app.entity_allowed(legal_entity_id)
  );

ALTER TABLE employee_compensation_components ENABLE ROW LEVEL SECURITY;
ALTER TABLE employee_compensation_components FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_scope ON employee_compensation_components
  USING (app.tenant_record_allowed(workspace_id, legal_entity_id, employee_id))
  WITH CHECK (
    workspace_id = NULLIF(current_setting('app.workspace_id', true), '')
    AND current_setting('app.role', true) IN ('owner', 'admin', 'finance')
    AND app.entity_allowed(legal_entity_id)
  );

ALTER TABLE payroll_periods ENABLE ROW LEVEL SECURITY;
ALTER TABLE payroll_periods FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_scope ON payroll_periods
  USING (
    workspace_id = NULLIF(current_setting('app.workspace_id', true), '')
    AND current_setting('app.role', true) <> 'employee'
    AND app.entity_allowed(legal_entity_id)
  )
  WITH CHECK (
    workspace_id = NULLIF(current_setting('app.workspace_id', true), '')
    AND current_setting('app.role', true) IN ('owner', 'admin', 'finance', 'approver')
    AND app.entity_allowed(legal_entity_id)
  );

ALTER TABLE payroll_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE payroll_items FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_scope ON payroll_items
  USING (app.tenant_record_allowed(workspace_id, legal_entity_id, employee_id))
  WITH CHECK (
    workspace_id = NULLIF(current_setting('app.workspace_id', true), '')
    AND current_setting('app.role', true) IN ('owner', 'admin', 'finance')
    AND app.entity_allowed(legal_entity_id)
  );

ALTER TABLE payroll_item_components ENABLE ROW LEVEL SECURITY;
ALTER TABLE payroll_item_components FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_scope ON payroll_item_components
  USING (
    workspace_id = NULLIF(current_setting('app.workspace_id', true), '')
    AND EXISTS (SELECT 1 FROM payroll_items item WHERE item.id = payroll_item_id)
  )
  WITH CHECK (
    workspace_id = NULLIF(current_setting('app.workspace_id', true), '')
    AND current_setting('app.role', true) IN ('owner', 'admin', 'finance')
    AND app.entity_allowed(legal_entity_id)
  );

ALTER TABLE payroll_approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE payroll_approvals FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_scope ON payroll_approvals
  USING (
    workspace_id = NULLIF(current_setting('app.workspace_id', true), '')
    AND current_setting('app.role', true) <> 'employee'
    AND app.entity_allowed(legal_entity_id)
  )
  WITH CHECK (
    workspace_id = NULLIF(current_setting('app.workspace_id', true), '')
    AND current_setting('app.role', true) IN ('owner', 'admin', 'finance', 'approver')
    AND app.entity_allowed(legal_entity_id)
  );

ALTER TABLE expenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE expenses FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_scope ON expenses
  USING (app.tenant_record_allowed(workspace_id, legal_entity_id, employee_id))
  WITH CHECK (
    workspace_id = NULLIF(current_setting('app.workspace_id', true), '')
    AND (
      current_setting('app.role', true) IN ('owner', 'admin', 'finance', 'approver')
      OR (
        current_setting('app.role', true) = 'employee'
        AND employee_id = NULLIF(current_setting('app.employee_id', true), '')
      )
    )
    AND app.entity_allowed(legal_entity_id)
  );

ALTER TABLE expense_approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE expense_approvals FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_scope ON expense_approvals
  USING (
    workspace_id = NULLIF(current_setting('app.workspace_id', true), '')
    AND (
      (
        current_setting('app.role', true) = 'employee'
        AND employee_id = NULLIF(current_setting('app.employee_id', true), '')
      )
      OR (
        current_setting('app.role', true) <> 'employee'
        AND app.entity_allowed(legal_entity_id)
      )
    )
  )
  WITH CHECK (
    workspace_id = NULLIF(current_setting('app.workspace_id', true), '')
    AND current_setting('app.role', true) IN ('owner', 'admin', 'finance', 'approver')
    AND app.entity_allowed(legal_entity_id)
  );

ALTER TABLE expense_budgets ENABLE ROW LEVEL SECURITY;
ALTER TABLE expense_budgets FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_scope ON expense_budgets
  USING (
    workspace_id = NULLIF(current_setting('app.workspace_id', true), '')
    AND current_setting('app.role', true) <> 'employee'
    AND app.entity_allowed(legal_entity_id)
  )
  WITH CHECK (
    workspace_id = NULLIF(current_setting('app.workspace_id', true), '')
    AND current_setting('app.role', true) IN ('owner', 'admin', 'finance')
    AND app.entity_allowed(legal_entity_id)
  );

ALTER TABLE exchange_rates ENABLE ROW LEVEL SECURITY;
ALTER TABLE exchange_rates FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_scope ON exchange_rates
  USING (workspace_id = NULLIF(current_setting('app.workspace_id', true), ''))
  WITH CHECK (
    workspace_id = NULLIF(current_setting('app.workspace_id', true), '')
    AND current_setting('app.role', true) IN ('owner', 'admin', 'finance')
  );

ALTER TABLE workspace_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE workspace_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_scope ON workspace_settings
  USING (workspace_id = NULLIF(current_setting('app.workspace_id', true), ''))
  WITH CHECK (
    workspace_id = NULLIF(current_setting('app.workspace_id', true), '')
    AND current_setting('app.role', true) IN ('owner', 'admin', 'finance')
  );

ALTER TABLE audit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_events FORCE ROW LEVEL SECURITY;
CREATE POLICY audit_read_scope ON audit_events
  FOR SELECT USING (
    workspace_id = NULLIF(current_setting('app.workspace_id', true), '')
    AND current_setting('app.role', true) IN ('owner', 'admin', 'auditor')
    AND app.entity_allowed(legal_entity_id)
  );
CREATE POLICY audit_insert_scope ON audit_events
  FOR INSERT WITH CHECK (
    workspace_id = NULLIF(current_setting('app.workspace_id', true), '')
  );
