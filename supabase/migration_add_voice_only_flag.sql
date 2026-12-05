-- Add voice_only flag to organizations so Voice-Only clients
-- skip Meta WhatsApp onboarding and only see the Voice AI workspace.
ALTER TABLE public.organizations
ADD COLUMN IF NOT EXISTS voice_only BOOLEAN DEFAULT FALSE;

ALTER TABLE public.organizations
ADD COLUMN IF NOT EXISTS has_voice_ai BOOLEAN DEFAULT FALSE;
