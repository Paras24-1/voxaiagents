-- ============================================================================
-- ThyroCare Self-Serve Ad Mappings, Bot Settings & Atomic Webhook Dedupe
-- Target: Hostinger Self-Hosted Supabase (Postgres)
--
-- SAFETY / MULTI-TENANT ISOLATION:
--   * Strictly ADDITIVE: does NOT alter organizations, conversations, leads,
--     messages, or any shared table used by other tenants.
--   * Strictly scoped by org_id with RLS enabled on every table.
--   * Idempotent: safe to re-run without overwriting user edits.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Shared updated_at trigger function (isolated name to avoid clobbering existing)
CREATE OR REPLACE FUNCTION set_thyrocare_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ----------------------------------------------------------------------------
-- 1. thyrocare_ad_mappings
--    Self-serve mapping: Meta referral.source_id -> plan / city / price / image
--    plan_id: 0 = show 3-plan menu, 1 = Full Body Basic, 2 = Complete Vitamins,
--             3 = Executive Full Body
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS thyrocare_ad_mappings (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id              UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  ad_id               TEXT NOT NULL,
  label               TEXT NOT NULL DEFAULT '',
  plan_id             INTEGER NOT NULL DEFAULT 0 CHECK (plan_id IN (0, 1, 2, 3)),
  city                TEXT,
  price_override      INTEGER CHECK (price_override IS NULL OR price_override >= 0),
  test_count_override INTEGER CHECK (test_count_override IS NULL OR test_count_override > 0),
  image_url           TEXT,
  welcome_caption     TEXT,
  is_active           BOOLEAN NOT NULL DEFAULT TRUE,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT thyrocare_ad_mappings_ad_id_nonempty CHECK (btrim(ad_id) <> ''),
  CONSTRAINT thyrocare_ad_mappings_unique_org_ad UNIQUE (org_id, ad_id)
);

CREATE INDEX IF NOT EXISTS idx_thyrocare_ad_mappings_org_active
  ON thyrocare_ad_mappings (org_id, is_active, updated_at DESC);

DROP TRIGGER IF EXISTS trg_thyrocare_ad_mappings_updated_at ON thyrocare_ad_mappings;
CREATE TRIGGER trg_thyrocare_ad_mappings_updated_at
  BEFORE UPDATE ON thyrocare_ad_mappings
  FOR EACH ROW EXECUTE FUNCTION set_thyrocare_updated_at();

ALTER TABLE thyrocare_ad_mappings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Thyrocare org members read ad mappings" ON thyrocare_ad_mappings;
CREATE POLICY "Thyrocare org members read ad mappings"
  ON thyrocare_ad_mappings FOR SELECT
  TO authenticated
  USING (
    org_id IN (
      SELECT u.org_id FROM users u WHERE u.id = (SELECT auth.uid())
    )
  );

DROP POLICY IF EXISTS "Thyrocare org admins manage ad mappings" ON thyrocare_ad_mappings;
CREATE POLICY "Thyrocare org admins manage ad mappings"
  ON thyrocare_ad_mappings FOR ALL
  TO authenticated
  USING (
    org_id IN (
      SELECT u.org_id FROM users u
      WHERE u.id = (SELECT auth.uid())
    )
  )
  WITH CHECK (
    org_id IN (
      SELECT u.org_id FROM users u
      WHERE u.id = (SELECT auth.uid())
    )
  );

-- ----------------------------------------------------------------------------
-- 2. thyrocare_unmapped_ads
--    Queue of unknown Meta referral.source_id values seen in live traffic
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS thyrocare_unmapped_ads (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id        UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  ad_id         TEXT NOT NULL,
  headline      TEXT,
  body          TEXT,
  source_url    TEXT,
  last_phone    TEXT,
  hit_count     INTEGER NOT NULL DEFAULT 1 CHECK (hit_count >= 1),
  status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'mapped', 'ignored')),
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT thyrocare_unmapped_ads_ad_id_nonempty CHECK (btrim(ad_id) <> ''),
  CONSTRAINT thyrocare_unmapped_ads_unique_org_ad UNIQUE (org_id, ad_id)
);

CREATE INDEX IF NOT EXISTS idx_thyrocare_unmapped_ads_org_status_seen
  ON thyrocare_unmapped_ads (org_id, status, last_seen_at DESC);

ALTER TABLE thyrocare_unmapped_ads ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Thyrocare org members read unmapped ads" ON thyrocare_unmapped_ads;
CREATE POLICY "Thyrocare org members read unmapped ads"
  ON thyrocare_unmapped_ads FOR SELECT
  TO authenticated
  USING (
    org_id IN (
      SELECT u.org_id FROM users u WHERE u.id = (SELECT auth.uid())
    )
  );

DROP POLICY IF EXISTS "Thyrocare org members update unmapped ads" ON thyrocare_unmapped_ads;
CREATE POLICY "Thyrocare org members update unmapped ads"
  ON thyrocare_unmapped_ads FOR UPDATE
  TO authenticated
  USING (
    org_id IN (
      SELECT u.org_id FROM users u WHERE u.id = (SELECT auth.uid())
    )
  )
  WITH CHECK (
    org_id IN (
      SELECT u.org_id FROM users u WHERE u.id = (SELECT auth.uid())
    )
  );

-- ----------------------------------------------------------------------------
-- 3. thyrocare_bot_settings
--    Per-org canonical plan catalog, unmapped fallback, and sharp 7:30 PM IST
--    follow-up configuration (supports free-form now + template later).
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS thyrocare_bot_settings (
  org_id                     UUID PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  unmapped_fallback          TEXT NOT NULL DEFAULT 'menu'
                               CHECK (unmapped_fallback IN ('menu', 'plan_1', 'plan_2', 'plan_3')),
  plan_catalog               JSONB NOT NULL DEFAULT '{}'::jsonb,
  followup_enabled           BOOLEAN NOT NULL DEFAULT TRUE,
  followup_time_ist          TEXT NOT NULL DEFAULT '19:30'
                               CHECK (followup_time_ist ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  followup_mode              TEXT NOT NULL DEFAULT 'free_form'
                               CHECK (followup_mode IN ('free_form', 'template')),
  followup_max_per_lead      INTEGER NOT NULL DEFAULT 7
                               CHECK (followup_max_per_lead BETWEEN 1 AND 30),
  followup_min_gap_minutes   INTEGER NOT NULL DEFAULT 15
                               CHECK (followup_min_gap_minutes BETWEEN 0 AND 1440),
  followup_skip_human_mode   BOOLEAN NOT NULL DEFAULT TRUE,
  followup_msg_unbooked      TEXT NOT NULL DEFAULT '',
  followup_msg_form_sent     TEXT NOT NULL DEFAULT '',
  followup_template_unbooked TEXT,
  followup_template_form_sent TEXT,
  updated_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_thyrocare_bot_settings_updated_at ON thyrocare_bot_settings;
CREATE TRIGGER trg_thyrocare_bot_settings_updated_at
  BEFORE UPDATE ON thyrocare_bot_settings
  FOR EACH ROW EXECUTE FUNCTION set_thyrocare_updated_at();

ALTER TABLE thyrocare_bot_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Thyrocare org members read bot settings" ON thyrocare_bot_settings;
CREATE POLICY "Thyrocare org members read bot settings"
  ON thyrocare_bot_settings FOR SELECT
  TO authenticated
  USING (
    org_id IN (
      SELECT u.org_id FROM users u WHERE u.id = (SELECT auth.uid())
    )
  );

DROP POLICY IF EXISTS "Thyrocare org members manage bot settings" ON thyrocare_bot_settings;
CREATE POLICY "Thyrocare org members manage bot settings"
  ON thyrocare_bot_settings FOR ALL
  TO authenticated
  USING (
    org_id IN (
      SELECT u.org_id FROM users u WHERE u.id = (SELECT auth.uid())
    )
  )
  WITH CHECK (
    org_id IN (
      SELECT u.org_id FROM users u WHERE u.id = (SELECT auth.uid())
    )
  );

-- ----------------------------------------------------------------------------
-- 4. thyrocare_inbound_dedupe
--    Atomic wamid deduplication table (prevents 0.7s race condition double-sends
--    from Meta delivering [unsupported] + [text + referral] simultaneously).
--    Accessed exclusively by n8n / server via service_role.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS thyrocare_inbound_dedupe (
  org_id     UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  message_id TEXT NOT NULL,
  wa_id      TEXT,
  event_type TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (org_id, message_id)
);

CREATE INDEX IF NOT EXISTS idx_thyrocare_dedupe_created_at
  ON thyrocare_inbound_dedupe (created_at);

ALTER TABLE thyrocare_inbound_dedupe ENABLE ROW LEVEL SECURITY;
-- Intentionally no authenticated/anon policies: service_role only.

-- ----------------------------------------------------------------------------
-- 5. Atomic helper RPCs for n8n (service_role)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION thyrocare_record_unmapped_ad(
  p_org_id     UUID,
  p_ad_id      TEXT,
  p_headline   TEXT DEFAULT NULL,
  p_body       TEXT DEFAULT NULL,
  p_source_url TEXT DEFAULT NULL,
  p_last_phone TEXT DEFAULT NULL
)
RETURNS VOID AS $$
BEGIN
  IF p_org_id IS NULL OR btrim(COALESCE(p_ad_id, '')) = '' THEN
    RETURN;
  END IF;
  INSERT INTO thyrocare_unmapped_ads (org_id, ad_id, headline, body, source_url, last_phone, hit_count, status, first_seen_at, last_seen_at)
  VALUES (p_org_id, btrim(p_ad_id), p_headline, p_body, p_source_url, p_last_phone, 1, 'pending', NOW(), NOW())
  ON CONFLICT (org_id, ad_id) DO UPDATE SET
    headline     = COALESCE(NULLIF(EXCLUDED.headline, ''), thyrocare_unmapped_ads.headline),
    body         = COALESCE(NULLIF(EXCLUDED.body, ''), thyrocare_unmapped_ads.body),
    source_url   = COALESCE(NULLIF(EXCLUDED.source_url, ''), thyrocare_unmapped_ads.source_url),
    last_phone   = COALESCE(NULLIF(EXCLUDED.last_phone, ''), thyrocare_unmapped_ads.last_phone),
    hit_count    = thyrocare_unmapped_ads.hit_count + 1,
    last_seen_at = NOW();
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION thyrocare_claim_message(
  p_org_id     UUID,
  p_message_id TEXT,
  p_wa_id      TEXT DEFAULT NULL,
  p_event_type TEXT DEFAULT 'text'
)
RETURNS BOOLEAN AS $$
DECLARE
  v_inserted INTEGER := 0;
BEGIN
  IF p_org_id IS NULL OR btrim(COALESCE(p_message_id, '')) = '' THEN
    RETURN TRUE;
  END IF;
  INSERT INTO thyrocare_inbound_dedupe (org_id, message_id, wa_id, event_type, created_at)
  VALUES (p_org_id, btrim(p_message_id), p_wa_id, p_event_type, NOW())
  ON CONFLICT (org_id, message_id) DO NOTHING;
  GET DIAGNOSTICS v_inserted = ROW_COUNT;
  RETURN v_inserted > 0;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE ALL ON FUNCTION thyrocare_record_unmapped_ad(UUID, TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION thyrocare_claim_message(UUID, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION thyrocare_record_unmapped_ad(UUID, TEXT, TEXT, TEXT, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION thyrocare_claim_message(UUID, TEXT, TEXT, TEXT) TO service_role;

-- ----------------------------------------------------------------------------
-- 5b. Explicit table privileges (required on self-hosted Hostinger Supabase)
-- ----------------------------------------------------------------------------
GRANT USAGE ON SCHEMA public TO authenticated, service_role;

GRANT ALL ON TABLE thyrocare_ad_mappings TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE thyrocare_ad_mappings TO authenticated;

GRANT ALL ON TABLE thyrocare_unmapped_ads TO service_role;
GRANT SELECT, UPDATE, DELETE ON TABLE thyrocare_unmapped_ads TO authenticated;

GRANT ALL ON TABLE thyrocare_bot_settings TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE thyrocare_bot_settings TO authenticated;

GRANT ALL ON TABLE thyrocare_inbound_dedupe TO service_role;

NOTIFY pgrst, 'reload schema';

-- ----------------------------------------------------------------------------
-- 6. Seed ONLY for ThyroCare org (idempotent: ON CONFLICT DO NOTHING)
--    Fixes the known ₹999 ads that previously mis-mapped to Executive ₹1,599!
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_org_id CONSTANT UUID := '15796123-1287-4e29-a364-2b0ae6c7a1f2';
BEGIN
  IF NOT EXISTS (SELECT 1 FROM organizations WHERE id = v_org_id) THEN
    RAISE NOTICE 'ThyroCare org % not found; skipping seed.', v_org_id;
    RETURN;
  END IF;

  INSERT INTO thyrocare_bot_settings (
    org_id,
    unmapped_fallback,
    plan_catalog,
    followup_enabled,
    followup_time_ist,
    followup_mode,
    followup_max_per_lead,
    followup_min_gap_minutes,
    followup_skip_human_mode,
    followup_msg_unbooked,
    followup_msg_form_sent,
    followup_template_unbooked,
    followup_template_form_sent
  )
  VALUES (
    v_org_id,
    'menu',
    '{
      "1": {
        "name": "Full Body CheckUp",
        "price": 999,
        "tests": 74,
        "bundle2": null,
        "bundle3": null,
        "image_url": "https://api.voxaiagents.com/storage/v1/object/public/thyrocare-media/whatsapp-2026-10-26-11-30-52.jpeg"
      },
      "2": {
        "name": "Complete Health Checkup With Vitamins",
        "price": 1499,
        "tests": 122,
        "bundle2": 2700,
        "bundle3": 3999,
        "image_url": "https://api.voxaiagents.com/storage/v1/object/public/thyrocare-media/2nd-project.jpeg"
      },
      "3": {
        "name": "Executive Full Body Checkup",
        "price": 1599,
        "tests": 128,
        "bundle2": 2999,
        "bundle3": 4499,
        "image_url": "https://api.voxaiagents.com/storage/v1/object/public/thyrocare-media/3rd.jpeg"
      }
    }'::jsonb,
    TRUE,
    '19:30',
    'free_form',
    7,
    15,
    TRUE,
    E'Namaste 🙏 Gentle reminder from *Thyrocare*!\n\nYour *{{plan_name}}* ({{price_label}}) home sample collection booking is still pending. Free home visit available tomorrow morning.\n\nReply with how many persons you want to book for, or reply *STOP* to opt out.\n\nનમસ્તે 🙏 *Thyrocare* તરફથી રિમાઇન્ડર!\nતમારું *{{plan_name}}* ({{price_label}}) બુકિંગ હજી બાકી છે. ફ્રી હોમ વિઝિટ ઉપલબ્ધ છે.\nકેટલા વ્યક્તિ માટે બુક કરવું છે તે લખીને મોકલો (અથવા બંધ કરવા *STOP* લખો).',
    E'Namaste 🙏 Gentle reminder from *Thyrocare*!\n\nWe noticed your booking details form for *{{plan_name}}* is still incomplete. Please share:\n• Beneficiary Name & Age/Sex\n• Full Address with Landmark\n• Mobile Number & Preferred Time\n\nOur team will confirm your free home sample collection right away! Reply *STOP* to opt out.\n\nનમસ્તે 🙏 *Thyrocare* તરફથી રિમાઇન્ડર!\nતમારી બુકિંગ વિગતો હજી પૂરી મળી નથી. કૃપા કરીને નામ/ઉંમર, પૂરું સરનામું, મોબાઇલ નંબર અને સમય મોકલી આપો જેથી અમે તમારું બુકિંગ કન્ફર્મ કરી શકીએ.',
    NULL,
    NULL
  )
  ON CONFLICT (org_id) DO NOTHING;

  -- Seed existing known ad IDs (₹999 ads properly mapped to plan_id = 1!)
  INSERT INTO thyrocare_ad_mappings (org_id, ad_id, label, plan_id, city, price_override, test_count_override, image_url, is_active)
  VALUES
    -- Newly reported live ₹999 ads (previously mis-mapped to plan 3 / Executive!)
    (v_org_id, '120253437616170065', '₹999 Special Offer — 72 Tests (All)', 1, 'All', 999, 72, 'https://api.voxaiagents.com/storage/v1/object/public/thyrocare-media/all-mai.jpeg', TRUE),
    (v_org_id, '120253437629870065', '₹999 Special Offer — 74 Tests (All)', 1, 'All', 999, 74, 'https://api.voxaiagents.com/storage/v1/object/public/thyrocare-media/all-mai.jpeg', TRUE),
    (v_org_id, '120253437580820065', '₹999 Special Offer — Ahmedabad', 1, 'Ahmedabad', 999, 74, 'https://api.voxaiagents.com/storage/v1/object/public/thyrocare-media/all-mai.jpeg', TRUE),
    (v_org_id, '120253492084350065', 'IG ₹999 — 72 Tests Ahmedabad (Jan)', 1, 'Ahmedabad', 999, 72, 'https://api.voxaiagents.com/storage/v1/object/public/thyrocare-media/ahmedabad-999.jpg', TRUE),
    -- Rest of ad_id_adall (verify plan/creative in dashboard if any is Executive)
    (v_org_id, '120253437623700065', 'AdAll 120253437623700065', 1, 'All', 999, 74, 'https://api.voxaiagents.com/storage/v1/object/public/thyrocare-media/all-mai.jpeg', TRUE),
    (v_org_id, '120253437573520065', 'AdAll 120253437573520065', 1, 'All', 999, 74, 'https://api.voxaiagents.com/storage/v1/object/public/thyrocare-media/all-mai.jpeg', TRUE),
    (v_org_id, '120253437580810065', 'AdAll 120253437580810065', 1, 'All', 999, 74, 'https://api.voxaiagents.com/storage/v1/object/public/thyrocare-media/all-mai.jpeg', TRUE),
    (v_org_id, '120253437573530065', 'AdAll 120253437573530065', 1, 'All', 999, 74, 'https://api.voxaiagents.com/storage/v1/object/public/thyrocare-media/all-mai.jpeg', TRUE),
    (v_org_id, '120253437628960065', 'AdAll 120253437628960065', 1, 'All', 999, 74, 'https://api.voxaiagents.com/storage/v1/object/public/thyrocare-media/all-mai.jpeg', TRUE),
    (v_org_id, '120253437549370065', 'Ad 120253437549370065', 1, 'All', 999, 74, 'https://api.voxaiagents.com/storage/v1/object/public/thyrocare-media/120253437549370065.jpeg', TRUE),
    (v_org_id, '120253437580800065', 'Ad 120253437580800065', 1, 'All', 999, 74, 'https://api.voxaiagents.com/storage/v1/object/public/thyrocare-media/120253437580800065.jpeg', TRUE),
    -- City-specific ads
    (v_org_id, '120253330315740065', 'Ahmedabad ₹999 (1)', 1, 'Ahmedabad', 999, 74, 'https://api.voxaiagents.com/storage/v1/object/public/thyrocare-media/ahmedabad-999.jpg', TRUE),
    (v_org_id, '120253330694900065', 'Ahmedabad ₹999 (2)', 1, 'Ahmedabad', 999, 74, 'https://api.voxaiagents.com/storage/v1/object/public/thyrocare-media/ahmedabad-999.jpg', TRUE),
    (v_org_id, '120253330334340065', 'Ahmedabad ₹999 (3)', 1, 'Ahmedabad', 999, 74, 'https://api.voxaiagents.com/storage/v1/object/public/thyrocare-media/ahmedabad-999.jpg', TRUE),
    (v_org_id, '120253099346870065', 'Ahmedabad ₹999 (4)', 1, 'Ahmedabad', 999, 74, 'https://api.voxaiagents.com/storage/v1/object/public/thyrocare-media/ahmedabad-999.jpg', TRUE),
    (v_org_id, '120253330884520065', 'Gandhinagar ₹999 (1)', 1, 'Gandhinagar', 999, 74, 'https://api.voxaiagents.com/storage/v1/object/public/thyrocare-media/gandhinagar-999.jpg', TRUE),
    (v_org_id, '120253330957160065', 'Gandhinagar ₹999 (2)', 1, 'Gandhinagar', 999, 74, 'https://api.voxaiagents.com/storage/v1/object/public/thyrocare-media/gandhinagar-999.jpg', TRUE),
    (v_org_id, '120251799654660065', 'Gandhinagar ₹999 (3)', 1, 'Gandhinagar', 999, 74, 'https://api.voxaiagents.com/storage/v1/object/public/thyrocare-media/gandhinagar-999.jpg', TRUE),
    (v_org_id, '120251023601030065', 'Mehsana ₹999', 1, 'Mehsana', 999, 74, 'https://api.voxaiagents.com/storage/v1/object/public/thyrocare-media/mehsana-1099.jpg', TRUE),
    (v_org_id, '120254089784840785', 'Nadiad ₹999', 1, 'Nadiad', 999, 74, 'https://api.voxaiagents.com/storage/v1/object/public/thyrocare-media/nadiad-1st.jpeg', TRUE),
    (v_org_id, '120254089724250785', 'Anand ₹999', 1, 'Anand', 999, 74, 'https://api.voxaiagents.com/storage/v1/object/public/thyrocare-media/surat-anand.jpeg', TRUE),
    (v_org_id, '120252808150060065', 'Rajkot ₹999', 1, 'Rajkot', 999, 74, 'https://api.voxaiagents.com/storage/v1/object/public/thyrocare-media/rajkot-1st.jpeg', TRUE),
    (v_org_id, '120252807825540065', 'Vadodara ₹999', 1, 'Vadodara', 999, 74, 'https://api.voxaiagents.com/storage/v1/object/public/thyrocare-media/vadodra-1st.jpeg', TRUE),
    (v_org_id, '120252808077490065', 'Surat ₹999', 1, 'Surat', 999, 74, 'https://api.voxaiagents.com/storage/v1/object/public/thyrocare-media/surat-1st.jpeg', TRUE),
    -- Executive ₹1,599 ad
    (v_org_id, '120253350305660065', 'Executive Full Body — 128 Tests ₹1,599', 3, 'All', 1599, 128, 'https://api.voxaiagents.com/storage/v1/object/public/thyrocare-media/executive-profile-128-tests.jpg', TRUE)
  ON CONFLICT (org_id, ad_id) DO NOTHING;
END $$;
