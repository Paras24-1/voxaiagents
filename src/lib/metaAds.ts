import { supabaseAdmin } from '@/lib/supabase'

export const META_GRAPH_VERSION = 'v21.0'
export const META_GRAPH_BASE = `https://graph.facebook.com/${META_GRAPH_VERSION}`

export interface MetaAdsConfig {
  accessToken: string | null
  accountId: string | null
  accountName: string | null
  currency: string
  missingColumns?: boolean
}

export function normalizeAccountId(accountId: string): string {
  const trimmed = accountId.trim()
  return trimmed.startsWith('act_') ? trimmed : `act_${trimmed}`
}

export function parseMetaError(data: any, fallback = 'Meta Graph API request failed'): string {
  if (!data) return fallback
  const err = data.error || data
  if (typeof err === 'string') return err
  return (
    err.error_user_msg ||
    err.message ||
    err.error_user_title ||
    fallback
  )
}

export async function getMetaAdsConfig(orgId: string): Promise<MetaAdsConfig> {
  const { data, error } = await supabaseAdmin
    .from('organization_settings')
    .select('meta_ads_access_token, meta_ads_account_id, meta_ads_account_name, meta_ads_currency')
    .eq('org_id', orgId)
    .maybeSingle()

  if (error) {
    // Gracefully surface if migration_add_meta_ads.sql hasn't been applied yet
    if (error.message?.includes('meta_ads_')) {
      return {
        accessToken: null,
        accountId: null,
        accountName: null,
        currency: 'USD',
        missingColumns: true,
      }
    }
    throw error
  }

  return {
    accessToken: data?.meta_ads_access_token || null,
    accountId: data?.meta_ads_account_id || null,
    accountName: data?.meta_ads_account_name || null,
    currency: data?.meta_ads_currency || 'USD',
  }
}

export async function metaGraphFetch<T = any>(
  path: string,
  accessToken: string,
  options: RequestInit = {}
): Promise<{ ok: boolean; status: number; data: T }> {
  const separator = path.includes('?') ? '&' : '?'
  const url = `${META_GRAPH_BASE}${path.startsWith('/') ? path : `/${path}`}${separator}access_token=${encodeURIComponent(accessToken)}`

  const res = await fetch(url, {
    ...options,
    cache: 'no-store',
  })

  const data = await res.json().catch(() => ({}))
  return { ok: res.ok, status: res.status, data }
}

const LEAD_ACTION_TYPES = new Set([
  'lead',
  'onsite_conversion.lead_grouped',
  'onsite_conversion.messaging_conversation_started_7d',
  'offsite_conversion.fb_pixel_lead',
])

export function extractLeadsCount(actions?: Array<{ action_type: string; value: string }>): number {
  if (!Array.isArray(actions)) return 0
  // Prefer onsite_conversion.lead_grouped or lead; avoid double counting by taking max or primary match
  const leadAction = actions.find((a) => a.action_type === 'lead')
  if (leadAction) return Number(leadAction.value) || 0

  const messagingAction = actions.find(
    (a) => a.action_type === 'onsite_conversion.messaging_conversation_started_7d'
  )
  if (messagingAction) return Number(messagingAction.value) || 0

  let total = 0
  for (const action of actions) {
    if (LEAD_ACTION_TYPES.has(action.action_type)) {
      total += Number(action.value) || 0
    }
  }
  return total
}
