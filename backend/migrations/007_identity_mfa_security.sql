ALTER TABLE users
  ADD COLUMN IF NOT EXISTS mfa_required BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS identity_provider_subject TEXT,
  ADD COLUMN IF NOT EXISTS identity_provider TEXT;

ALTER TABLE user_sessions
  ADD COLUMN IF NOT EXISTS mfa_verified_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS mfa_method TEXT;

CREATE TABLE IF NOT EXISTS user_mfa_totp (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  secret_ciphertext TEXT NOT NULL,
  secret_iv TEXT NOT NULL,
  secret_auth_tag TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'enabled', 'disabled')),
  confirmed_at TIMESTAMPTZ,
  disabled_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, user_id)
);

CREATE TABLE IF NOT EXISTS identity_provider_configs (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  provider_name TEXT NOT NULL CHECK (length(trim(provider_name)) BETWEEN 1 AND 120),
  issuer_url TEXT NOT NULL CHECK (issuer_url ~ '^https://'),
  client_id TEXT NOT NULL CHECK (length(trim(client_id)) BETWEEN 1 AND 240),
  discovery_url TEXT NOT NULL CHECK (discovery_url ~ '^https://'),
  status TEXT NOT NULL DEFAULT 'disabled' CHECK (status IN ('disabled', 'configured', 'enabled')),
  created_by_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  approved_by_user_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
  approved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (approved_by_user_id IS NULL OR approved_at IS NOT NULL),
  UNIQUE (workspace_id, provider_name)
);

ALTER TABLE user_mfa_totp ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_mfa_totp FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_scope ON user_mfa_totp
  USING (workspace_id = NULLIF(current_setting('app.workspace_id', true), '')
    AND user_id = NULLIF(current_setting('app.user_id', true), ''))
  WITH CHECK (workspace_id = NULLIF(current_setting('app.workspace_id', true), '')
    AND user_id = NULLIF(current_setting('app.user_id', true), ''));

ALTER TABLE identity_provider_configs ENABLE ROW LEVEL SECURITY;
ALTER TABLE identity_provider_configs FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_scope ON identity_provider_configs
  USING (workspace_id = NULLIF(current_setting('app.workspace_id', true), '')
    AND current_setting('app.role', true) IN ('owner', 'admin'))
  WITH CHECK (workspace_id = NULLIF(current_setting('app.workspace_id', true), '')
    AND current_setting('app.role', true) IN ('owner', 'admin'));

DO $$
DECLARE
  table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'user_mfa_totp', 'identity_provider_configs'
  ] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS audit_%I_changes ON %I', table_name, table_name);
    EXECUTE format(
      'CREATE TRIGGER audit_%I_changes AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION app.capture_audit_event()',
      table_name, table_name
    );
  END LOOP;
END
$$;
