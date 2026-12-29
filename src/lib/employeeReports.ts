import { supabaseAdmin } from '@/lib/supabase'
import { cleanPhone } from '@/lib/osmoPhonebooks'
export {
  EMPLOYEE_REPORT_SCENARIOS,
  normalizeReportCategory,
  getScenarioConfig,
  getPhoneLast10,
} from '@/lib/employeeReportConfig'
export type {
  EmployeeReportCategory,
  ScenarioFieldDef,
  ScenarioConfig,
} from '@/lib/employeeReportConfig'
import { getPhoneLast10 } from '@/lib/employeeReportConfig'

export const OSMO_RO2_ORG_ID = 'e7c673e9-818e-4dd3-818e-7dfb51a1007b'

export function getNormalizedPhone(raw: unknown): string {
  const cleaned = cleanPhone(raw)
  return cleaned || String(raw || '').replace(/\D/g, '')
}

/**
 * Generates exact indexed phone variants so Supabase hits B-tree indexes
 * (`idx_leads_phone_number`, `idx_conversations_org_phone`) instead of slow
 * leading-wildcard `ilike('%...')` sequential scans.
 */
export function getPhoneVariants(raw: unknown): string[] {
  const last10 = getPhoneLast10(raw)
  if (last10.length < 10) return []
  const cleaned = String(raw || '').replace(/\D/g, '')
  return Array.from(new Set([
    cleaned,
    `91${last10}`,
    last10,
    `+91${last10}`,
    `+91 ${last10}`,
    `0${last10}`,
    `${last10.slice(0, 5)} ${last10.slice(5)}`,
    `+91 ${last10.slice(0, 5)} ${last10.slice(5)}`,
  ].filter(Boolean)))
}

// Fast in-memory cache for OSMO RO 2 org UUID resolution
let cachedOrgId: { id: string; expiresAt: number } | null = null

export async function resolveOsmoRo2OrgId(): Promise<string | null> {
  if (cachedOrgId && Date.now() < cachedOrgId.expiresAt) {
    return cachedOrgId.id
  }

  try {
    const { data: exact } = await supabaseAdmin
      .from('organizations')
      .select('id')
      .eq('id', OSMO_RO2_ORG_ID)
      .maybeSingle()

    if (exact?.id) {
      cachedOrgId = { id: exact.id, expiresAt: Date.now() + 10 * 60 * 1000 }
      return exact.id
    }

    const { data: bySlug } = await supabaseAdmin
      .from('organizations')
      .select('id, name, slug')
      .or('slug.ilike.%osmo-ro-2%,slug.ilike.%osmo_ro_2%,name.ilike.%osmo ro 2%,name.ilike.%osmo 2%')
      .limit(1)
      .maybeSingle()

    if (bySlug?.id) {
      cachedOrgId = { id: bySlug.id, expiresAt: Date.now() + 10 * 60 * 1000 }
      return bySlug.id
    }
  } catch (err) {
    console.error('[resolveOsmoRo2OrgId] error:', err)
  }

  return null
}

// Lightweight per-IP in-memory rate limiter for public endpoints
const rateBuckets = new Map<string, { count: number; resetAt: number }>()

export function checkRateLimit(key: string, maxRequests: number, windowMs: number): boolean {
  const now = Date.now()
  if (rateBuckets.size > 2000) {
    Array.from(rateBuckets.entries()).forEach(([k, v]) => {
      if (now > v.resetAt) rateBuckets.delete(k)
    })
  }
  const bucket = rateBuckets.get(key)
  if (!bucket || now > bucket.resetAt) {
    rateBuckets.set(key, { count: 1, resetAt: now + windowMs })
    return true
  }
  if (bucket.count >= maxRequests) return false
  bucket.count += 1
  return true
}

export function getClientIp(req: Request): string {
  const forwarded = req.headers.get('x-forwarded-for')
  if (forwarded) return forwarded.split(',')[0].trim()
  return req.headers.get('x-real-ip') || 'unknown'
}

export function parseJsonSafe(raw: unknown): Record<string, any> {
  if (!raw) return {}
  if (typeof raw === 'object' && !Array.isArray(raw)) return { ...(raw as Record<string, any>) }
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed
    } catch {}
  }
  return {}
}
