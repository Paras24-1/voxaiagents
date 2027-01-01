import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin, getUserProfile } from '@/lib/supabase'
import {
  isThyrocareOrgId,
  getDefaultBotSettings,
  normalizePlanCatalog,
} from '@/lib/thyrocareConfig'

export const dynamic = 'force-dynamic'

const VALID_FALLBACKS = new Set(['menu', 'plan_1', 'plan_2', 'plan_3'])
const VALID_MODES = new Set(['free_form', 'template'])
const TIME_RE = /^([01][0-9]|2[0-3]):[0-5][0-9]$/

export async function GET(req: NextRequest) {
  try {
    const profile = await getUserProfile(req)
    if (!profile) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    if (!isThyrocareOrgId(profile.orgId)) {
      return NextResponse.json({ error: 'Feature not enabled for this organization.' }, { status: 403 })
    }

    const { data, error } = await supabaseAdmin
      .from('thyrocare_bot_settings')
      .select('*')
      .eq('org_id', profile.orgId)
      .maybeSingle()

    if (error && error.code !== '42P01') throw error
    const defaults = getDefaultBotSettings(profile.orgId)
    return NextResponse.json({
      migrationPending: error?.code === '42P01',
      settings: data
        ? { ...defaults, ...data, plan_catalog: normalizePlanCatalog(data.plan_catalog) }
        : defaults,
    })
  } catch (err: any) {
    console.error('[thyrocare/settings GET]', err)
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
    const defaults = getDefaultBotSettings(profile.orgId)

    const unmapped_fallback = String(body.unmapped_fallback ?? defaults.unmapped_fallback)
    if (!VALID_FALLBACKS.has(unmapped_fallback)) {
      return NextResponse.json({ error: 'Invalid unmapped_fallback value.' }, { status: 400 })
    }

    const followup_mode = String(body.followup_mode ?? defaults.followup_mode)
    if (!VALID_MODES.has(followup_mode)) {
      return NextResponse.json({ error: 'Invalid followup_mode value.' }, { status: 400 })
    }

    const followup_time_ist = String(body.followup_time_ist ?? defaults.followup_time_ist).trim()
    if (!TIME_RE.test(followup_time_ist)) {
      return NextResponse.json({ error: 'followup_time_ist must be HH:MM (24-hour IST).' }, { status: 400 })
    }

    const maxPerLead = Math.round(Number(body.followup_max_per_lead ?? defaults.followup_max_per_lead))
    if (!Number.isFinite(maxPerLead) || maxPerLead < 1 || maxPerLead > 30) {
      return NextResponse.json({ error: 'followup_max_per_lead must be between 1 and 30.' }, { status: 400 })
    }

    const minGap = Math.round(Number(body.followup_min_gap_minutes ?? defaults.followup_min_gap_minutes))
    if (!Number.isFinite(minGap) || minGap < 0 || minGap > 1440) {
      return NextResponse.json({ error: 'followup_min_gap_minutes must be between 0 and 1440.' }, { status: 400 })
    }

    const payload = {
      org_id: profile.orgId,
      unmapped_fallback,
      plan_catalog: normalizePlanCatalog(body.plan_catalog ?? defaults.plan_catalog),
      followup_enabled: body.followup_enabled === undefined ? defaults.followup_enabled : Boolean(body.followup_enabled),
      followup_time_ist,
      followup_mode,
      followup_max_per_lead: maxPerLead,
      followup_min_gap_minutes: minGap,
      followup_skip_human_mode:
        body.followup_skip_human_mode === undefined
          ? defaults.followup_skip_human_mode
          : Boolean(body.followup_skip_human_mode),
      followup_msg_unbooked: String(body.followup_msg_unbooked ?? defaults.followup_msg_unbooked).trim().slice(0, 3500),
      followup_msg_form_sent: String(body.followup_msg_form_sent ?? defaults.followup_msg_form_sent).trim().slice(0, 3500),
      followup_template_unbooked: body.followup_template_unbooked
        ? String(body.followup_template_unbooked).trim().slice(0, 200)
        : null,
      followup_template_form_sent: body.followup_template_form_sent
        ? String(body.followup_template_form_sent).trim().slice(0, 200)
        : null,
    }

    const { data, error } = await supabaseAdmin
      .from('thyrocare_bot_settings')
      .upsert(payload, { onConflict: 'org_id' })
      .select()
      .single()

    if (error) throw error
    return NextResponse.json({
      settings: { ...defaults, ...data, plan_catalog: normalizePlanCatalog(data.plan_catalog) },
    })
  } catch (err: any) {
    console.error('[thyrocare/settings PUT]', err)
    return NextResponse.json({ error: err?.message || String(err) }, { status: 500 })
  }
}
