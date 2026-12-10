-- ============================================================
-- Daily 7 PM WhatsApp Report Configuration on organization_settings
-- ============================================================

ALTER TABLE organization_settings
  ADD COLUMN IF NOT EXISTS daily_report_enabled BOOLEAN DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS daily_report_phone TEXT,
  ADD COLUMN IF NOT EXISTS daily_report_time TEXT DEFAULT '19:00',
  ADD COLUMN IF NOT EXISTS daily_report_timezone TEXT DEFAULT 'Asia/Kolkata',
  ADD COLUMN IF NOT EXISTS daily_report_template_name TEXT,
  ADD COLUMN IF NOT EXISTS daily_report_last_sent_at TIMESTAMPTZ;
