-- Migration: Add Meta Ads Manager connection columns to organization_settings
ALTER TABLE public.organization_settings
  ADD COLUMN IF NOT EXISTS meta_ads_access_token text,
  ADD COLUMN IF NOT EXISTS meta_ads_account_id text,
  ADD COLUMN IF NOT EXISTS meta_ads_account_name text,
  ADD COLUMN IF NOT EXISTS meta_ads_currency text DEFAULT 'USD';
