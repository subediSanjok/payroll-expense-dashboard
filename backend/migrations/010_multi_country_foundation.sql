CREATE TABLE IF NOT EXISTS country_module_registry (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT COALESCE(NULLIF(current_setting('app.workspace_id', true), ''), 'WS-DEFAULT')
    REFERENCES workspaces(id) ON DELETE CASCADE,
  jurisdiction_code CHAR(2) NOT NULL CHECK (jurisdiction_code ~ '^[A-Z]{2}$'),
  module_type TEXT NOT NULL CHECK (module_type IN ('payroll', 'tax', 'social_security', 'payment')),
  status TEXT NOT NULL DEFAULT 'placeholder'
    CHECK (status IN ('placeholder', 'disabled', 'configured', 'active')),
  readiness_label TEXT NOT NULL DEFAULT 'Not compliance-reviewed',
  implementation_notes TEXT,
  activated_at TIMESTAMPTZ,
  activated_by_user_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, jurisdiction_code, module_type),
  CHECK (
    status <> 'active'
    OR (jurisdiction_code = 'NP' AND module_type IN ('payroll', 'tax', 'social_security', 'payment'))
  )
);

INSERT INTO country_module_registry (
  id, workspace_id, jurisdiction_code, module_type, status,
  readiness_label, implementation_notes
)
VALUES
  ('CMR-NP-PAYROLL','WS-DEFAULT','NP','payroll','active','Compliance foundation in progress','Nepal payroll components and controls exist, but statutory rules require verified official approval.'),
  ('CMR-NP-TAX','WS-DEFAULT','NP','tax','configured','Not production approved','No unverified tax formula is enabled.'),
  ('CMR-NP-SOCIAL','WS-DEFAULT','NP','social_security','placeholder','Not compliance-reviewed','SSF and related treatment require official sources and professional approval.'),
  ('CMR-NP-PAYMENT','WS-DEFAULT','NP','payment','configured','Sandbox only','No live bank/payment execution is enabled.')
ON CONFLICT (workspace_id, jurisdiction_code, module_type) DO NOTHING;

ALTER TABLE country_module_registry ENABLE ROW LEVEL SECURITY;
ALTER TABLE country_module_registry FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_scope ON country_module_registry
  USING (workspace_id = NULLIF(current_setting('app.workspace_id', true), '')
    AND current_setting('app.role', true) IN ('owner', 'admin', 'finance', 'approver', 'auditor'))
  WITH CHECK (workspace_id = NULLIF(current_setting('app.workspace_id', true), '')
    AND current_setting('app.role', true) IN ('owner', 'admin'));

CREATE OR REPLACE FUNCTION app.prevent_country_module_activation()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'active' AND NEW.jurisdiction_code <> 'NP' THEN
    RAISE EXCEPTION 'Only Nepal is activated in this release';
  END IF;
  IF NEW.status = 'active' AND NEW.jurisdiction_code = 'NP'
    AND NEW.module_type IN ('tax', 'social_security', 'payment') THEN
    RAISE EXCEPTION 'Nepal tax, social-security, and live payment modules require external approval before activation';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status = 'active' AND NEW.status <> 'active' THEN
    RAISE EXCEPTION 'Activated country modules cannot be silently disabled';
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS prevent_country_module_activation ON country_module_registry;
CREATE TRIGGER prevent_country_module_activation
  BEFORE INSERT OR UPDATE ON country_module_registry
  FOR EACH ROW EXECUTE FUNCTION app.prevent_country_module_activation();

DROP TRIGGER IF EXISTS audit_country_module_registry_changes ON country_module_registry;
CREATE TRIGGER audit_country_module_registry_changes
  AFTER INSERT OR UPDATE OR DELETE ON country_module_registry
  FOR EACH ROW EXECUTE FUNCTION app.capture_audit_event();
