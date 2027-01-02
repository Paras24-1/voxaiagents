import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin, getUserProfile } from '@/lib/supabase'
import {
  isThyrocareOrgId,
  getDefaultBotSettings,
  normalizePlanCatalog,
  isValidHttpUrl,
  sanitizeAdId,
  detectMappingMismatch,
  type ThyrocarePlanId,
} from '@/lib/thyrocareConfig'

export const dynamic = 'force-dynamic'

function parsePlanId(raw: unknown): ThyrocarePlanId | null {
  const n = Number(raw)
  if (Number.isInteger(n) && n >= 0 && n <= 3) return n as ThyrocarePlanId
  return null
}

function parseOptionalInt(raw: unknown, min = 0): number | null | 'invalid' {
  if (raw === undefined || raw === null || String(raw).trim() === '') return null
  const n = Number(raw)
  if (!Number.isFinite(n) || n < min) return 'invalid'
  return Math.round(n)
}

export async function GET(req: NextRequest) {
  try {
    const profile = await getUserProfile(req)
    if (!profile) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    if (!isThyrocareOrgId(profile.orgId)) {
      return NextResponse.json({ error: 'Feature not enabled for this organization.' }, { status: 403 })
    }

    const [mappingsRes, unmappedRes, settingsRes] = await Promise.all([
      supabaseAdmin
        .from('thyrocare_ad_mappings')
        .select('*')
        .eq('org_id', profile.orgId)
        .order('updated_at', { ascending: false }),
      supabaseAdmin
        .from('thyrocare_unmapped_ads')
        .select('*')
        .eq('org_id', profile.orgId)
        .order('last_seen_at', { ascending: false })
        .limit(200),
      supabaseAdmin
        .from('thyrocare_bot_settings')
        .select('*')
        .eq('org_id', profile.orgId)
        .maybeSingle(),
    ])

    const missingTable =
      mappingsRes.error?.code === '42P01' ||
      unmappedRes.error?.code === '42P01' ||
      settingsRes.error?.code === '42P01'

    if (missingTable) {
      return NextResponse.json({
        migrationPending: true,
        mappings: [],
        unmappedAds: [],
        settings: getDefaultBotSettings(profile.orgId),
        error: 'Database migration supabase/migration_thyrocare_ad_mappings.sql has not been applied yet.',
      })
    }

    if (mappingsRes.error) throw mappingsRes.error
    if (unmappedRes.error) throw unmappedRes.error
    if (settingsRes.error) throw settingsRes.error

    const defaults = getDefaultBotSettings(profile.orgId)
    const settings = settingsRes.data
      ? {
          ...defaults,
          ...settingsRes.data,
          plan_catalog: normalizePlanCatalog(settingsRes.data.plan_catalog),
        }
      : defaults

    const unmappedByAdId = new Map<string, any>()
    for (const u of unmappedRes.data || []) {
      unmappedByAdId.set(u.ad_id, u)
    }

    const mappings = (mappingsRes.data || []).map((m: any) => {
      const ref = unmappedByAdId.get(m.ad_id)
      const mismatch = detectMappingMismatch(
        m,
        settings.plan_catalog,
        ref ? `${ref.headline || ''} ${ref.body || ''}` : ''
      )
      return { ...m, mismatch_warning: mismatch }
    })

    return NextResponse.json({
      migrationPending: false,
      mappings,
      unmappedAds: unmappedRes.data || [],
      settings,
    })
  } catch (err: any) {
    console.error('[thyrocare/ad-mappings GET]', err)
    return NextResponse.json({ error: err?.message || String(err) }, { status: 500 })
  }
}

function parseAdIds(rawIds: unknown, fallbackSingle: unknown): string[] {
  const parts: string[] = []
  const push = (v: unknown) => {
    for (const token of String(v || '').split(/[\s,;|\n\r]+/)) {
      const cleaned = sanitizeAdId(token)
      if (cleaned) parts.push(cleaned)
    }
  }
  if (Array.isArray(rawIds)) {
    for (const item of rawIds) push(item)
  } else if (rawIds !== undefined && rawIds !== null) {
    push(rawIds)
  }
  if (parts.length === 0 && fallbackSingle !== undefined && fallbackSingle !== null) {
    push(fallbackSingle)
  }
  return Array.from(new Set(parts))
}

export async function POST(req: NextRequest) {
  try {
    const profile = await getUserProfile(req)
    if (!profile) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    if (!isThyrocareOrgId(profile.orgId)) {
      return NextResponse.json({ error: 'Feature not enabled for this organization.' }, { status: 403 })
    }

    const body = await req.json()
    const adIds = parseAdIds(body.ad_ids, body.ad_id)
    if (adIds.length === 0) {
      return NextResponse.json({ error: 'At least one valid Ad ID (source_id) is required.' }, { status: 400 })
    }
    if (adIds.length > 100) {
      return NextResponse.json({ error: 'Maximum 100 Ad IDs per save.' }, { status: 400 })
    }
    if (adIds.some(id => id.length > 120)) {
      return NextResponse.json({ error: 'Each Ad ID must be 120 characters or fewer.' }, { status: 400 })
    }

    const raw_plan_id = parsePlanId(body.plan_id ?? 0)
    if (raw_plan_id === null) {
      return NextResponse.json({ error: 'plan_id must be 0, 1, 2, or 3.' }, { status: 400 })
    }

    const image_url = body.image_url ? String(body.image_url).trim() : null
    if (image_url && !isValidHttpUrl(image_url)) {
      return NextResponse.json({ error: 'image_url must be a valid http(s) URL.' }, { status: 400 })
    }

    // If user uploaded/attached a creative image, never silently leave plan_id = 0 (menu suppresses photo!)
    const plan_id: ThyrocarePlanId = raw_plan_id === 0 && image_url ? 1 : raw_plan_id

    const price_override = parseOptionalInt(body.price_override, 0)
    if (price_override === 'invalid') {
      return NextResponse.json({ error: 'price_override must be a valid non-negative number.' }, { status: 400 })
    }

    const test_count_override = parseOptionalInt(body.test_count_override, 1)
    if (test_count_override === 'invalid') {
      return NextResponse.json({ error: 'test_count_override must be a valid positive number.' }, { status: 400 })
    }

    const shared = {
      org_id: profile.orgId,
      label: String(body.label || '').trim().slice(0, 160),
      plan_id,
      city: body.city ? String(body.city).trim().slice(0, 80) : null,
      price_override,
      test_count_override,
      image_url,
      welcome_caption: body.welcome_caption ? String(body.welcome_caption).trim().slice(0, 1000) : null,
      is_active: body.is_active === undefined ? true : Boolean(body.is_active),
    }

    const rows = adIds.map(ad_id => ({ ...shared, ad_id }))

    const { data, error } = await supabaseAdmin
      .from('thyrocare_ad_mappings')
      .upsert(rows, { onConflict: 'org_id,ad_id' })
      .select()

    if (error) throw error

    // Auto-mark matching unmapped ad rows as mapped
    await supabaseAdmin
      .from('thyrocare_unmapped_ads')
      .update({ status: 'mapped' })
      .eq('org_id', profile.orgId)
      .in('ad_id', adIds)

    return NextResponse.json({
      mapping: (data || [])[0] || null,
      mappings: data || [],
      count: (data || []).length,
    })
  } catch (err: any) {
    console.error('[thyrocare/ad-mappings POST]', err)
    return NextResponse.json({ error: err?.message || String(err) }, { status: 500 })
  }
}

export async function PUT(req: NextRequest) {
  try {
    const profile = await getUserProfile(req)
    if (!profile) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    if (!isThyrocareOrgId(profile.orgId)) {
      return NextResponse.json({ error: 'Feature not enabled for this organization.' }, { status: 403 })
    }

    const body = await req.json()
    const id = String(body.id || '').trim()
    if (!id) return NextResponse.json({ error: 'Mapping id is required.' }, { status: 400 })

    const patch: Record<string, any> = {}
    if (body.ad_id !== undefined) {
      const ad_id = sanitizeAdId(body.ad_id)
      if (!ad_id || ad_id.length > 120) {
        return NextResponse.json({ error: 'Valid Ad ID (source_id) is required.' }, { status: 400 })
      }
      patch.ad_id = ad_id
    }
    if (body.label !== undefined) patch.label = String(body.label || '').trim().slice(0, 160)
    if (body.plan_id !== undefined) {
      const plan_id = parsePlanId(body.plan_id)
      if (plan_id === null) return NextResponse.json({ error: 'plan_id must be 0, 1, 2, or 3.' }, { status: 400 })
      patch.plan_id = plan_id
    }
    if (body.city !== undefined) patch.city = body.city ? String(body.city).trim().slice(0, 80) : null
    if (body.price_override !== undefined) {
      const v = parseOptionalInt(body.price_override, 0)
      if (v === 'invalid') return NextResponse.json({ error: 'Invalid price_override.' }, { status: 400 })
      patch.price_override = v
    }
    if (body.test_count_override !== undefined) {
      const v = parseOptionalInt(body.test_count_override, 1)
      if (v === 'invalid') return NextResponse.json({ error: 'Invalid test_count_override.' }, { status: 400 })
      patch.test_count_override = v
    }
    if (body.image_url !== undefined) {
      const u = body.image_url ? String(body.image_url).trim() : null
      if (u && !isValidHttpUrl(u)) return NextResponse.json({ error: 'image_url must be a valid http(s) URL.' }, { status: 400 })
      patch.image_url = u
    }
    if (body.welcome_caption !== undefined) {
      patch.welcome_caption = body.welcome_caption ? String(body.welcome_caption).trim().slice(0, 1000) : null
    }
    if (body.is_active !== undefined) patch.is_active = Boolean(body.is_active)

    if (Object.keys(patch).length === 0) {
      return NextResponse.json({ error: 'No fields to update.' }, { status: 400 })
    }

    const { data, error } = await supabaseAdmin
      .from('thyrocare_ad_mappings')
      .update(patch)
      .eq('id', id)
      .eq('org_id', profile.orgId)
      .select()
      .single()

    if (error) {
      if (error.code === '23505') {
        return NextResponse.json({ error: 'Another mapping already uses this Ad ID.' }, { status: 409 })
      }
      throw error
    }

    if (patch.ad_id) {
      await supabaseAdmin
        .from('thyrocare_unmapped_ads')
        .update({ status: 'mapped' })
        .eq('org_id', profile.orgId)
        .eq('ad_id', patch.ad_id)
    }

    return NextResponse.json({ mapping: data })
  } catch (err: any) {
    console.error('[thyrocare/ad-mappings PUT]', err)
    return NextResponse.json({ error: err?.message || String(err) }, { status: 500 })
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const profile = await getUserProfile(req)
    if (!profile) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    if (!isThyrocareOrgId(profile.orgId)) {
      return NextResponse.json({ error: 'Feature not enabled for this organization.' }, { status: 403 })
    }

    const { searchParams } = new URL(req.url)
    const id = String(searchParams.get('id') || '').trim()
    if (!id) return NextResponse.json({ error: 'id is required.' }, { status: 400 })

    const { error } = await supabaseAdmin
      .from('thyrocare_ad_mappings')
      .delete()
      .eq('id', id)
      .eq('org_id', profile.orgId)

    if (error) throw error
    return NextResponse.json({ ok: true })
  } catch (err: any) {
    console.error('[thyrocare/ad-mappings DELETE]', err)
    return NextResponse.json({ error: err?.message || String(err) }, { status: 500 })
  }
}
