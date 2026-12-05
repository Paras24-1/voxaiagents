-- Add per-agent configurable post-call extraction schema
ALTER TABLE public.agents
ADD COLUMN IF NOT EXISTS extraction_schema JSONB DEFAULT '[]'::jsonb;

-- Allow Voice Call leads in public.leads without requiring a WhatsApp conversation_id
ALTER TABLE public.leads
ALTER COLUMN conversation_id DROP NOT NULL;

ALTER TABLE public.leads
ADD COLUMN IF NOT EXISTS source TEXT;

CREATE INDEX IF NOT EXISTS idx_leads_org_phone ON public.leads(org_id, phone_number);
