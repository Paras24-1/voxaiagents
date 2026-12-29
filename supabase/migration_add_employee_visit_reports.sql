-- ============================================================
-- Employee Field Visit Reports (OSMO RO 2 ONLY)
-- Safe additive migration: does NOT alter `leads` or affect any other org.
-- Includes composite indexes + strict RLS.
-- ============================================================

CREATE TABLE IF NOT EXISTS employee_visit_reports (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id            UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  lead_id           UUID REFERENCES leads(id) ON DELETE SET NULL,
  conversation_id   UUID REFERENCES conversations(id) ON DELETE SET NULL,
  employee_name     TEXT NOT NULL,
  employee_phone    TEXT,
  phone_number      TEXT NOT NULL,
  phone_last10      TEXT NOT NULL,
  contact_name      TEXT,
  category          TEXT NOT NULL DEFAULT 'customer',
  previous_category TEXT,
  is_new_lead       BOOLEAN NOT NULL DEFAULT FALSE,
  photo_url         TEXT,
  latitude          DOUBLE PRECISION,
  longitude         DOUBLE PRECISION,
  location_accuracy DOUBLE PRECISION,
  location_address  TEXT,
  maps_url          TEXT,
  details           JSONB NOT NULL DEFAULT '{}'::jsonb,
  notes             TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Composite indexes matching exact dashboard & Lead CRM drawer queries
CREATE INDEX IF NOT EXISTS idx_emp_reports_org_created
  ON employee_visit_reports (org_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_emp_reports_org_lead_created
  ON employee_visit_reports (org_id, lead_id, created_at DESC)
  WHERE lead_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_emp_reports_org_category_created
  ON employee_visit_reports (org_id, category, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_emp_reports_org_phone_last10
  ON employee_visit_reports (org_id, phone_last10);

-- Enable Row Level Security (public form writes go through server API via service role)
ALTER TABLE employee_visit_reports ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Org members can read employee visit reports" ON employee_visit_reports;
CREATE POLICY "Org members can read employee visit reports"
  ON employee_visit_reports
  FOR SELECT
  TO authenticated
  USING (
    org_id IN (
      SELECT u.org_id FROM users u WHERE u.id = auth.uid()
    )
  );
