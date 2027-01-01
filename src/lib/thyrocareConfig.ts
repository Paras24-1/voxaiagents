export const THYROCARE_ORG_ID = '15796123-1287-4e29-a364-2b0ae6c7a1f2'
export const THYROCARE_ORG_SLUG = 'thyrocare'

export function isThyrocareOrg(
  org: { id?: string | null; slug?: string | null } | null | undefined
): boolean {
  if (!org) return false
  if (org.id === THYROCARE_ORG_ID) return true
  return (org.slug || '').trim().toLowerCase() === THYROCARE_ORG_SLUG
}

export function isThyrocareOrgId(orgId?: string | null): boolean {
  return Boolean(orgId && orgId === THYROCARE_ORG_ID)
}

export type ThyrocarePlanId = 0 | 1 | 2 | 3
export type UnmappedFallbackMode = 'menu' | 'plan_1' | 'plan_2' | 'plan_3'
export type FollowupMode = 'free_form' | 'template'

export interface ThyrocarePlanSpec {
  name: string
  price: number
  tests: number
  bundle2: number | null
  bundle3: number | null
  image_url: string
}

export type ThyrocarePlanCatalog = Record<'1' | '2' | '3', ThyrocarePlanSpec>

export interface ThyrocareAdMapping {
  id: string
  org_id: string
  ad_id: string
  label: string
  plan_id: ThyrocarePlanId
  city: string | null
  price_override: number | null
  test_count_override: number | null
  image_url: string | null
  welcome_caption: string | null
  is_active: boolean
  created_at: string
  updated_at: string
}

export interface ThyrocareUnmappedAd {
  id: string
  org_id: string
  ad_id: string
  headline: string | null
  body: string | null
  source_url: string | null
  last_phone: string | null
  hit_count: number
  status: 'pending' | 'mapped' | 'ignored'
  first_seen_at: string
  last_seen_at: string
}

export interface ThyrocareBotSettings {
  org_id: string
  unmapped_fallback: UnmappedFallbackMode
  plan_catalog: ThyrocarePlanCatalog
  followup_enabled: boolean
  followup_time_ist: string
  followup_mode: FollowupMode
  followup_max_per_lead: number
  followup_min_gap_minutes: number
  followup_skip_human_mode: boolean
  followup_msg_unbooked: string
  followup_msg_form_sent: string
  followup_template_unbooked: string | null
  followup_template_form_sent: string | null
  updated_at?: string
}

export const THYROCARE_CITIES = [
  'All',
  'Ahmedabad',
  'Gandhinagar',
  'Mehsana',
  'Nadiad',
  'Anand',
  'Rajkot',
  'Vadodara',
  'Surat',
  'Sanand',
] as const

export const DEFAULT_PLAN_CATALOG: ThyrocarePlanCatalog = {
  '1': {
    name: 'Full Body Checkup',
    price: 999,
    tests: 74,
    bundle2: null,
    bundle3: null,
    image_url: 'https://www.voxaiagents.com/thyrocare-plans/full-body-checkup-999-74.jpg',
  },
  '2': {
    name: 'Complete Profile',
    price: 1399,
    tests: 122,
    bundle2: null,
    bundle3: null,
    image_url: 'https://www.voxaiagents.com/thyrocare-plans/complete-profile-1399-122.jpg',
  },
  '3': {
    name: 'Executive Profile',
    price: 1399,
    tests: 128,
    bundle2: 2699,
    bundle3: null,
    image_url: 'https://www.voxaiagents.com/thyrocare-plans/executive-profile-1399-128.jpg',
  },
}

export const DEFAULT_FOLLOWUP_MSG_UNBOOKED = [
  'Namaste 🙏 Gentle reminder from *Thyrocare*!',
  '',
  'Your *{{plan_name}}* ({{price_label}}) home sample collection booking is still pending. Free home visit available tomorrow morning.',
  '',
  'Reply with how many persons you want to book for, or reply *STOP* to opt out.',
  '',
  'નમસ્તે 🙏 *Thyrocare* તરફથી રિમાઇન્ડર!',
  'તમારું *{{plan_name}}* ({{price_label}}) બુકિંગ હજી બાકી છે. ફ્રી હોમ વિઝિટ ઉપલબ્ધ છે.',
  'કેટલા વ્યક્તિ માટે બુક કરવું છે તે લખીને મોકલો (અથવા બંધ કરવા *STOP* લખો).',
].join('\n')

export const DEFAULT_FOLLOWUP_MSG_FORM_SENT = [
  'Namaste 🙏 Gentle reminder from *Thyrocare*!',
  '',
  'We noticed your booking details form for *{{plan_name}}* is still incomplete. Please share:',
  '• Beneficiary Name & Age/Sex',
  '• Full Address with Landmark',
  '• Mobile Number & Preferred Time',
  '',
  'Our team will confirm your free home sample collection right away! Reply *STOP* to opt out.',
  '',
  'નમસ્તે 🙏 *Thyrocare* તરફથી રિમાઇન્ડર!',
  'તમારી બુકિંગ વિગતો હજી પૂરી મળી નથી. કૃપા કરીને નામ/ઉંમર, પૂરું સરનામું, મોબાઇલ નંબર અને સમય મોકલી આપો જેથી અમે તમારું બુકિંગ કન્ફર્મ કરી શકીએ.',
].join('\n')

export function getDefaultBotSettings(orgId = THYROCARE_ORG_ID): ThyrocareBotSettings {
  return {
    org_id: orgId,
    unmapped_fallback: 'menu',
    plan_catalog: DEFAULT_PLAN_CATALOG,
    followup_enabled: true,
    followup_time_ist: '19:30',
    followup_mode: 'free_form',
    followup_max_per_lead: 7,
    followup_min_gap_minutes: 15,
    followup_skip_human_mode: true,
    followup_msg_unbooked: DEFAULT_FOLLOWUP_MSG_UNBOOKED,
    followup_msg_form_sent: DEFAULT_FOLLOWUP_MSG_FORM_SENT,
    followup_template_unbooked: null,
    followup_template_form_sent: null,
  }
}

export function normalizePlanCatalog(raw: unknown): ThyrocarePlanCatalog {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, any>) : {}
  const pick = (key: '1' | '2' | '3'): ThyrocarePlanSpec => {
    const src = obj[key] && typeof obj[key] === 'object' ? obj[key] : {}
    const def = DEFAULT_PLAN_CATALOG[key]
    const numOrNull = (v: unknown, fallback: number | null) => {
      if (v === null || v === '') return null
      const n = Number(v)
      return Number.isFinite(n) && n >= 0 ? Math.round(n) : fallback
    }
    return {
      name: typeof src.name === 'string' && src.name.trim() ? src.name.trim() : def.name,
      price: Number.isFinite(Number(src.price)) && Number(src.price) > 0 ? Math.round(Number(src.price)) : def.price,
      tests: Number.isFinite(Number(src.tests)) && Number(src.tests) > 0 ? Math.round(Number(src.tests)) : def.tests,
      bundle2: numOrNull(src.bundle2, def.bundle2),
      bundle3: numOrNull(src.bundle3, def.bundle3),
      image_url: typeof src.image_url === 'string' && isValidHttpUrl(src.image_url) ? src.image_url.trim() : def.image_url,
    }
  }
  return { '1': pick('1'), '2': pick('2'), '3': pick('3') }
}

export function isValidHttpUrl(val?: string | null): boolean {
  if (!val) return false
  const trimmed = val.trim()
  if (!trimmed) return false
  try {
    const u = new URL(trimmed)
    return u.protocol === 'https:' || u.protocol === 'http:'
  } catch {
    return false
  }
}

export function sanitizeAdId(val: unknown): string {
  return String(val || '').replace(/\s+/g, '').trim()
}

export function getPlanLabel(planId: ThyrocarePlanId, catalog?: ThyrocarePlanCatalog): string {
  if (planId === 0) return 'Show 3-Plan Menu'
  const c = catalog || DEFAULT_PLAN_CATALOG
  const spec = c[String(planId) as '1' | '2' | '3']
  return spec ? `Plan ${planId}: ${spec.name} (₹${spec.price.toLocaleString('en-IN')})` : `Plan ${planId}`
}

/**
 * Flags obvious price/label mismatches (e.g. "₹999" in label/headline while mapped to Plan 3 ₹1,599).
 */
export function detectMappingMismatch(
  mapping: Pick<ThyrocareAdMapping, 'label' | 'plan_id' | 'price_override'>,
  catalog: ThyrocarePlanCatalog,
  adText?: string | null
): string | null {
  if (mapping.plan_id === 0) return null
  const spec = catalog[String(mapping.plan_id) as '1' | '2' | '3']
  if (!spec) return null
  const effectivePrice = mapping.price_override ?? spec.price
  const combined = `${mapping.label || ''} ${adText || ''}`
  const priceHits = Array.from(combined.matchAll(/(?:₹|rs\.?\s*)\s*(\d{3,4})/gi)).map(m => Number(m[1]))
  if (priceHits.length === 0) return null
  const distinct = Array.from(new Set(priceHits.filter(n => n >= 499 && n <= 5000)))
  if (distinct.length > 0 && !distinct.includes(effectivePrice)) {
    return `Ad text mentions ₹${distinct.join('/₹')}, but mapping quotes ₹${effectivePrice}`
  }
  return null
}

/**
 * Suggests plan/city/price/tests when user clicks "Map Now" from an unmapped ad.
 */
export function suggestMappingFromAdText(ad: Pick<ThyrocareUnmappedAd, 'headline' | 'body'>): {
  plan_id: ThyrocarePlanId
  city: string
  price_override: number | null
  test_count_override: number | null
} {
  const txt = `${ad.headline || ''} ${ad.body || ''}`.toLowerCase()
  let plan_id: ThyrocarePlanId = 0
  let price_override: number | null = null
  let test_count_override: number | null = null

  if (/executive|128\s*test/.test(txt)) {
    plan_id = 3
    price_override = 1399
    test_count_override = 128
  } else if (/complete\s*profile|122\s*test/.test(txt)) {
    plan_id = 2
    price_override = 1399
    test_count_override = 122
  } else if (/1399|1,399/.test(txt)) {
    plan_id = 2
    price_override = 1399
    test_count_override = 122
  } else if (/999|72\s*test|74\s*test|73\s*test/.test(txt)) {
    plan_id = 1
    price_override = 999
    const m = txt.match(/(\d{2,3})\s*test/)
    test_count_override = m ? Number(m[1]) : 74
  }

  let city = 'All'
  for (const c of THYROCARE_CITIES) {
    if (c === 'All') continue
    if (txt.includes(c.toLowerCase())) {
      city = c
      break
    }
  }
  return { plan_id, city, price_override, test_count_override }
}
