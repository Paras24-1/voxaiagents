-- ============================================================
-- Unified Single-Project Voice Migration
-- Consolidates all Voice tables into the Main Supabase DB
-- using non-colliding table names (voice_organizations, voice_campaigns).
-- Safe & idempotent: can be run even if migration_add_voice_core.sql was run earlier.
-- ============================================================

-- 1. Voice Organizations (replaces colliding Voice DB `organizations` table)
CREATE TABLE IF NOT EXISTS public.voice_organizations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT,
    wallet_balance NUMERIC(10, 4) NOT NULL DEFAULT 0.0000,
    vobiz_auth_id TEXT,
    vobiz_auth_token TEXT,
    google_sheets_webhook_url TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- 2. Voice Agents
CREATE TABLE IF NOT EXISTS public.agents (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL,
    name TEXT NOT NULL,
    voice_id TEXT DEFAULT '',
    voice_profile TEXT DEFAULT '',
    language TEXT NOT NULL DEFAULT 'en',
    lang_code TEXT DEFAULT 'US',
    active BOOLEAN DEFAULT true,
    system_prompt TEXT DEFAULT '',
    inbound_system_prompt TEXT DEFAULT '',
    outbound_system_prompt TEXT DEFAULT '',
    temperature NUMERIC(3,2) DEFAULT 0.70,
    speech_threshold INTEGER DEFAULT -42,
    silence_detection INTEGER DEFAULT 600,
    telephone_number TEXT DEFAULT '',
    transfer_number TEXT DEFAULT '',
    notification_email TEXT,
    avatar_url TEXT,
    description TEXT,
    avg_latency INTEGER DEFAULT 0,
    emotion_tone TEXT DEFAULT 'helpful and friendly',
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- 3. Script Versions
CREATE TABLE IF NOT EXISTS public.script_versions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    agent_id UUID NOT NULL REFERENCES public.agents(id) ON DELETE CASCADE,
    version INTEGER NOT NULL,
    system_prompt TEXT,
    inbound_system_prompt TEXT,
    outbound_system_prompt TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- 4. Call Logs
CREATE TABLE IF NOT EXISTS public.call_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL,
    agent_id UUID REFERENCES public.agents(id) ON DELETE SET NULL,
    from_phone_number TEXT,
    to_phone_number TEXT,
    duration_seconds INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL,
    recording_url TEXT,
    transcript TEXT,
    cost NUMERIC(10, 4) NOT NULL DEFAULT 0.0000,
    call_sid TEXT,
    call_uuid TEXT,
    lead_details JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

ALTER TABLE public.call_logs ADD COLUMN IF NOT EXISTS call_sid TEXT;
ALTER TABLE public.call_logs ADD COLUMN IF NOT EXISTS call_uuid TEXT;
ALTER TABLE public.call_logs ADD COLUMN IF NOT EXISTS lead_details JSONB;

-- 5. Voice Campaigns (replaces colliding Voice DB `campaigns` table)
CREATE TABLE IF NOT EXISTS public.voice_campaigns (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL,
    agent_id UUID NOT NULL REFERENCES public.agents(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'draft',
    total_contacts INTEGER NOT NULL DEFAULT 0,
    completed_contacts INTEGER NOT NULL DEFAULT 0,
    successful_contacts INTEGER NOT NULL DEFAULT 0,
    failed_contacts INTEGER NOT NULL DEFAULT 0,
    phonebook_id UUID,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- 6. Campaign Contacts
CREATE TABLE IF NOT EXISTS public.campaign_contacts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    campaign_id UUID NOT NULL REFERENCES public.voice_campaigns(id) ON DELETE CASCADE,
    phone_number TEXT NOT NULL,
    name TEXT,
    status TEXT NOT NULL DEFAULT 'pending',
    attempts INTEGER NOT NULL DEFAULT 0,
    duration_seconds INTEGER NOT NULL DEFAULT 0,
    recording_url TEXT,
    answered BOOLEAN NOT NULL DEFAULT false,
    error_message TEXT,
    call_sid TEXT,
    metadata JSONB DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

ALTER TABLE public.campaign_contacts ADD COLUMN IF NOT EXISTS call_sid TEXT;

-- 7. Voice Usage Records
CREATE TABLE IF NOT EXISTS public.usage_records (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL,
    metric TEXT NOT NULL,
    amount INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- Drop strict organizations(id) FKs if created by an earlier migration so both orgId and mapped voice_org_id work
ALTER TABLE public.agents DROP CONSTRAINT IF EXISTS agents_organization_id_fkey;
ALTER TABLE public.call_logs DROP CONSTRAINT IF EXISTS call_logs_organization_id_fkey;
ALTER TABLE public.voice_campaigns DROP CONSTRAINT IF EXISTS voice_campaigns_organization_id_fkey;

-- 8. Indexes
CREATE INDEX IF NOT EXISTS idx_agents_org_id ON public.agents(organization_id);
CREATE INDEX IF NOT EXISTS idx_agents_phone ON public.agents(telephone_number);
CREATE INDEX IF NOT EXISTS idx_call_logs_org_id ON public.call_logs(organization_id);
CREATE INDEX IF NOT EXISTS idx_call_logs_agent_id ON public.call_logs(agent_id);
CREATE INDEX IF NOT EXISTS idx_call_logs_call_sid ON public.call_logs(call_sid);
CREATE INDEX IF NOT EXISTS idx_voice_campaigns_org_id ON public.voice_campaigns(organization_id);
CREATE INDEX IF NOT EXISTS idx_campaign_contacts_campaign_id ON public.campaign_contacts(campaign_id);
CREATE INDEX IF NOT EXISTS idx_usage_records_org_id ON public.usage_records(organization_id);

-- 9. Seed voice_organizations for existing organizations so wallet queries succeed
INSERT INTO public.voice_organizations (id, name, wallet_balance)
SELECT COALESCE(NULLIF(voice_org_id, '')::uuid, id), name, COALESCE(voice_wallet_credits, 0)
FROM public.organizations
ON CONFLICT (id) DO NOTHING;

-- 10. Row Level Security (Service Role full access)
ALTER TABLE public.voice_organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.script_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.call_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.voice_campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.campaign_contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.usage_records ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'voice_organizations' AND policyname = 'Service role full access on voice_organizations') THEN
    CREATE POLICY "Service role full access on voice_organizations" ON public.voice_organizations FOR ALL USING (true) WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'agents' AND policyname = 'Service role full access on agents') THEN
    CREATE POLICY "Service role full access on agents" ON public.agents FOR ALL USING (true) WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'script_versions' AND policyname = 'Service role full access on script_versions') THEN
    CREATE POLICY "Service role full access on script_versions" ON public.script_versions FOR ALL USING (true) WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'call_logs' AND policyname = 'Service role full access on call_logs') THEN
    CREATE POLICY "Service role full access on call_logs" ON public.call_logs FOR ALL USING (true) WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'voice_campaigns' AND policyname = 'Service role full access on voice_campaigns') THEN
    CREATE POLICY "Service role full access on voice_campaigns" ON public.voice_campaigns FOR ALL USING (true) WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'campaign_contacts' AND policyname = 'Service role full access on campaign_contacts') THEN
    CREATE POLICY "Service role full access on campaign_contacts" ON public.campaign_contacts FOR ALL USING (true) WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'usage_records' AND policyname = 'Service role full access on usage_records') THEN
    CREATE POLICY "Service role full access on usage_records" ON public.usage_records FOR ALL USING (true) WITH CHECK (true);
  END IF;
END $$;
